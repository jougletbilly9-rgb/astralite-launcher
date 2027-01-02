'use strict';
const { app, BrowserWindow, clipboard, ipcMain, safeStorage, shell } = require('electron');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const config = require('./config.json');
const auth = require('./core/auth');
const official = require('./core/official');
const { installGame, buildCommand, startGame } = require('./core/launch');
const { ping } = require('./core/ping');
const { fetchJson } = require('./core/download');
const { fetchSkin } = require('./core/skin');
const { fetchNews } = require('./core/news');
const { loadPack, syncPack, needsUpdate } = require('./core/pack');
const { installForge } = require('./core/game');

const root = process.env.ASTRALITE_HOME || path.join(app.getPath('appData'), '.astralite');
const minecraftDir = process.env.ASTRALITE_MINECRAFT || path.join(app.getPath('appData'), '.minecraft');
app.setPath('userData', path.join(root, 'launcher'));

const sources = {
  baseUrl: config.githubRepo ? `https://raw.githubusercontent.com/${config.githubRepo}/main/pack/` : null,
  bundledDir: path.join(__dirname, '..', 'pack').replace('app.asar', 'app.asar.unpacked'),
  cacheDir: path.join(root, 'cache'),
};
// Lancement direct, sans le launcher officiel. Mojang a autorisé l'application le 31 décembre 2026.
const direct = config.directLaunch || process.env.ASTRALITE_DIRECT === '1';
const accountFile = path.join(root, 'compte.bin');
const settingsFile = path.join(root, 'reglages.json');
const totalRamGb = Math.round(os.totalmem() / 2 ** 30);
const maxRamGb = Math.max(4, totalRamGb - 4);

const CHECK_PACK = 60 * 1000; // GitHub garde en plus pack.json jusqu'à cinq minutes en mémoire
const CHECK_LAUNCHER = 5 * 60 * 1000;

let window;
let pack;
let ready; // réglages et liste des mods lus : la fenêtre, elle, n'attend pas
let settings = { variant: null, ramGb: {} };
let busy = false;
let normalBounds = null;
let account = null; // { name, uuid, refreshToken }
let session = null;
let skin = null; // image du skin, en data URL
let loginAbort = null;
let game = null;
let launcherUpdate = null; // nouvelle version du launcher, à installer par « Mettre à jour »
let updater = null; // { look, install }, absent hors de l'application fabriquée

const send = (channel, data) => {
  if (window && !window.isDestroyed()) window.webContents.send(channel, data);
};

async function saveSettings() {
  await fsp.mkdir(root, { recursive: true });
  await fsp.writeFile(settingsFile, JSON.stringify(settings, null, 2));
}

async function loadLocal() {
  try {
    settings = { ...settings, ...JSON.parse(await fsp.readFile(settingsFile, 'utf8')) };
  } catch {
    /* premier démarrage */
  }
  if (!direct) return;
  try {
    account = JSON.parse(safeStorage.decryptString(await fsp.readFile(accountFile)));
  } catch {
    account = null;
  }
  skin = account && (await fsp.readFile(skinFile(account.uuid)).then(skinUrl, () => null));
}

const skinFile = (uuid) => path.join(sources.cacheDir, `skin-${uuid}.png`);
const skinUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;
const publicAccount = () => account && { name: account.name, skin };

/** Relit le skin chez Mojang ; en cas d'échec, la dernière tête connue reste affichée. */
async function refreshSkin() {
  if (!account) return;
  const { uuid } = account;
  try {
    const png = await fetchSkin(uuid);
    if (account?.uuid !== uuid) return; // déconnecté entre-temps
    skin = png && skinUrl(png);
    send('account', publicAccount());
    if (!png) return await fsp.rm(skinFile(uuid), { force: true });
    await fsp.mkdir(sources.cacheDir, { recursive: true });
    await fsp.writeFile(skinFile(uuid), png);
  } catch (error) {
    console.error('skin', error.message);
  }
}

async function saveAccount() {
  if (!account) return fsp.rm(accountFile, { force: true });
  // Sans chiffrement disponible, on redemande la connexion plutôt que d'écrire le jeton en clair.
  if (!safeStorage.isEncryptionAvailable()) return;
  await fsp.mkdir(root, { recursive: true });
  await fsp.writeFile(accountFile, safeStorage.encryptString(JSON.stringify(account)));
}

async function openSession(tokens) {
  session = await auth.minecraftSession(config.microsoftClientId, tokens.access_token);
  account = { name: session.name, uuid: session.uuid, refreshToken: tokens.refresh_token ?? account?.refreshToken };
  await saveAccount();
}

async function currentSession() {
  if (!account) throw new Error("Connecte-toi d'abord avec ton compte Microsoft.");
  if (session && session.expiresAt - Date.now() > 10 * 60 * 1000) return session;
  try {
    await openSession(await auth.refresh(config.microsoftClientId, account.refreshToken));
  } catch (error) {
    if (error.expired) {
      account = session = skin = null;
      await saveAccount();
    }
    throw error;
  }
  return session;
}

const ramFor = (variant) => Math.min(settings.ramGb[variant.id] ?? variant.ramGb, maxRamGb);

const gameDirOf = (variant) => path.join(root, 'instances', variant.id);
const outdated = (variant) => needsUpdate({ pack, variant: variant.id, gameDir: gameDirOf(variant) });

async function publicState() {
  return {
    version: app.getVersion(),
    server: pack.server,
    minecraft: pack.minecraft,
    variants: await Promise.all(pack.variants.map(async (v) => ({ ...v, ramGb: ramFor(v), defaultRamGb: v.ramGb, outdated: await outdated(v) }))),
    launcherUpdate,
    variant: pack.variants.some((v) => v.id === settings.variant) ? settings.variant : pack.variants[0].id,
    maxRamGb,
    totalRamGb,
    busy,
    direct,
    account: publicAccount(),
    playing: Boolean(game),
  };
}

function findVariant(id) {
  const variant = pack.variants.find((v) => v.id === id);
  if (!variant) throw new Error('Version inconnue.');
  return variant;
}

/** Relit la liste des mods et signale quand elle n'a pas pu être vérifiée en ligne. */
async function refreshPack() {
  const { pack: latest, source } = await loadPack(sources);
  pack = latest;
  if (sources.baseUrl && source !== 'en ligne') send('outdated');
}

/** Cherche un nouveau pack pendant que le launcher reste ouvert, pour que le bouton change tout seul. */
async function lookForPack() {
  if (busy) return;
  const { pack: latest, source } = await loadPack(sources);
  if (busy || source !== 'en ligne' || JSON.stringify(latest) === JSON.stringify(pack)) return;
  pack = latest;
  send('updates');
}

/** À la fermeture du jeu : le bouton change sans attendre la prochaine recherche. */
function lookForUpdates() {
  lookForPack().catch(() => {});
  updater?.look();
}

async function playDirect(variantId, report) {
  report('Connexion au compte', 0);
  const player = await currentSession();
  const variant = findVariant(variantId);
  const gameDir = gameDirOf(variant);
  const files = await installGame(root, minecraftDir, pack, report);
  await syncPack({ pack, variant: variant.id, gameDir, sources, onProgress: (f, done, total) => report('Téléchargement des mods', 0.6 + 0.38 * f, done, total) });
  await official.saveServer(gameDir, pack.server);
  report('Lancement de Minecraft', 0.99);
  const args = buildCommand({ game: files, gameDir, session: player, ramMb: ramFor(variant) * 1024, launcherVersion: app.getVersion() });
  game = await startGame({
    java: files.java,
    args,
    gameDir,
    logFile: path.join(root, 'logs', 'jeu.log'),
    onExit: (code) => {
      game = null;
      send('game', { playing: false, crashed: code !== 0 });
      lookForUpdates();
    },
  });
  send('game', { playing: true });
}

const syncMods = (variant, report) =>
  syncPack({ pack, variant: variant.id, gameDir: gameDirOf(variant), sources, onProgress: (f, done, total) => report('Téléchargement des mods', f, done, total) });

/** Une seule préparation à la fois, jamais pendant que le jeu est ouvert. */
async function prepare(task) {
  if (busy) throw new Error('Une préparation est déjà en cours.');
  if (game) throw new Error('Minecraft est déjà ouvert.');
  busy = true;
  const report = (label, fraction, done, total) => send('progress', { label, fraction, done, total });
  try {
    report('Recherche de mises à jour', 0);
    await refreshPack();
    return await task(report);
  } catch (error) {
    if (['EBUSY', 'EPERM'].includes(error.code)) throw new Error("Un fichier du jeu est utilisé. Ferme Minecraft, puis réessaie.");
    throw error;
  } finally {
    busy = false;
  }
}

/** « Mettre à jour » : les mods, puis le launcher, qui se rouvre tout seul. Ne lance jamais le jeu. */
const update = (variantId, retry) => prepare(async (report) => {
  const variant = findVariant(variantId);
  if (await outdated(variant)) await syncMods(variant, report);
  if (!updater || !(launcherUpdate || retry)) return {};
  return updater.install(report);
});

/** Lance le jeu ou, si le pack a changé, installe seulement la mise à jour. Renvoie ce qui a été fait. */
const play = (variantId) => prepare(async (report) => {
  const variant = findVariant(variantId);
  const gameDir = gameDirOf(variant);
  if (await outdated(variant)) {
    await syncMods(variant, report);
    return { updated: true };
  }
  if (direct) {
    await playDirect(variantId, report);
    return { updated: false };
  }
  report('Recherche du launcher officiel', 0);
  const launcher = await official.findLauncher();
  if (!launcher) throw new Error("Installe d'abord le launcher officiel de Minecraft, depuis minecraft.net.");
  const versionId = await installForge(root, minecraftDir, pack, report);
  await syncPack({ pack, variant: variant.id, gameDir, sources, onProgress: (f, done, total) => report('Téléchargement des mods', 0.4 + 0.58 * f, done, total) });
  await official.saveServer(gameDir, pack.server);
  report('Création du profil', 0.99);
  await official.saveProfile({ minecraftDir, gameDir, versionId, ramGb: ramFor(variant), label: variant.name, icon: await profileIcon() });
  await official.openLauncher(launcher);
  return { updated: false };
});

async function profileIcon() {
  const image = await fsp.readFile(path.join(__dirname, 'ui', 'profil.png'));
  return `data:image/png;base64,${image.toString('base64')}`;
}

/** Petite fenêtre centrée pendant un téléchargement, puis retour à la taille d'avant. */
async function compact(on) {
  if (on && !normalBounds) {
    const maximized = window.isMaximized();
    if (maximized) window.unmaximize();
    normalBounds = { ...window.getBounds(), maximized };
    window.setMinimumSize(560, 380);
    window.setSize(560, 380);
    window.center();
  } else if (!on && normalBounds) {
    const { maximized, ...bounds } = normalBounds;
    normalBounds = null;
    window.setBounds(bounds);
    window.setMinimumSize(940, 600);
    if (maximized) window.maximize();
  }
}

const handlers = {
  compact: async (on) => compact(Boolean(on)),
  state: async () => publicState(),
  selectVariant: async (id) => {
    settings.variant = findVariant(id).id;
    await saveSettings();
  },
  setRam: async (id, value) => {
    const variant = findVariant(id);
    const ram = Math.round(Number(value));
    if (!(ram >= 3 && ram <= maxRamGb)) throw new Error('Quantité de RAM invalide.');
    settings.ramGb[variant.id] = ram;
    await saveSettings();
  },
  login: async () => {
    if (!direct) throw new Error("La connexion n'est pas activée dans cette version.");
    loginAbort?.abort();
    const abort = (loginAbort = new AbortController());
    const login = await auth.startLogin(config.microsoftClientId);
    if (abort.signal.aborted) return null;
    send('login-code', { code: login.userCode });
    clipboard.writeText(login.userCode);
    if (/^https:\/\/([\w-]+\.)*(microsoft|microsoftonline)\.com\//.test(login.url)) shell.openExternal(login.url);
    const tokens = await auth.waitForLogin(config.microsoftClientId, login, abort.signal);
    if (!tokens) return null;
    await openSession(tokens);
    refreshSkin();
    return publicState();
  },
  cancelLogin: async () => loginAbort?.abort(),
  logout: async () => {
    if (account) await fsp.rm(skinFile(account.uuid), { force: true });
    account = session = skin = null;
    await saveAccount();
    return publicState();
  },
  play,
  update,
  ping: async () => (pack.server.address ? ping(pack.server.address) : null),
  news: async () => {
    // Les photos sont à côté de news.json, en ligne comme dans le launcher.
    const withImages = (news, base) =>
      news.map((entry) => ({ ...entry, items: (entry.items ?? []).map((item) => ({ ...item, image: new URL(item.image, base).href })) }));
    const local = async () =>
      withImages(JSON.parse(await fsp.readFile(path.join(sources.bundledDir, 'news.json'), 'utf8')), pathToFileURL(path.join(sources.bundledDir, 'news.json')));
    if (!sources.baseUrl) return local();
    const [written, automatic] = await Promise.all([
      fetchJson(`${sources.baseUrl}news.json`, { timeout: 8000 }).then((news) => withImages(news, sources.baseUrl)).catch(local),
      fetchNews(config.githubRepo, sources.cacheDir),
    ]);
    // Le tri garde l'ordre des articles d'un même jour : ceux écrits à la main passent devant.
    return [...written, ...automatic].sort((a, b) => b.date.localeCompare(a.date));
  },
  openFolder: async (what) => {
    const dir = what === 'logs' ? path.join(root, 'logs') : path.join(root, 'instances', findVariant(what).id);
    await fsp.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  },
};

for (const [name, handler] of Object.entries(handlers)) {
  ipcMain.handle(name, async (event, ...args) => {
    try {
      await ready;
      return { value: await handler(...args) };
    } catch (error) {
      console.error(name, error);
      return { error: error.message };
    }
  });
}

/** Signale une nouvelle version du launcher. Rien n'est téléchargé ni installé avant le clic sur « Mettre à jour ». */
function watchLauncher() {
  if (!app.isPackaged || !config.githubRepo) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  let version;
  // Après un échec, on propose seulement : un launcher impossible à mettre à jour ne doit pas empêcher de jouer.
  const fail = (error) => {
    console.error('mise à jour', error.message);
    launcherUpdate = null;
    return { failed: version };
  };
  autoUpdater.on('error', (error) => console.error('mise à jour', error.message));
  autoUpdater.on('update-available', (info) => {
    if (version === info.version) return;
    version = info.version;
    if (settings.updateTried === version) return send('update', { version });
    launcherUpdate = version;
    send('updates');
  });
  updater = {
    look: () => busy || autoUpdater.checkForUpdates().catch(() => {}),
    install: async (report) => {
      const progress = (p) => report('Téléchargement du launcher', p.percent / 100, p.transferred, p.total);
      autoUpdater.on('download-progress', progress);
      try {
        report('Téléchargement du launcher', 0);
        await autoUpdater.checkForUpdates(); // une version encore plus récente a pu sortir
        await autoUpdater.downloadUpdate();
        report('Installation, le launcher va se rouvrir', 1);
        settings.updateTried = version;
        await saveSettings().catch(() => {});
        autoUpdater.quitAndInstall(true, true);
        // Le launcher se ferme ici. S'il est encore ouvert après ce délai, l'installation n'a pas démarré.
        await new Promise((resolve) => setTimeout(resolve, 20000));
        return fail(new Error("l'installation n'a pas démarré"));
      } catch (error) {
        return fail(error);
      } finally {
        autoUpdater.off('download-progress', progress);
      }
    },
  };
  updater.look();
  setInterval(updater.look, CHECK_LAUNCHER);
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120,
    height: 680,
    minWidth: 940,
    minHeight: 600,
    show: false,
    backgroundColor: '#0f0e1a',
    title: 'Astralite',
    icon: path.join(__dirname, 'ui', 'logo.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => {
    window.show();
    send('shown');
  });
  window.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    // La fenêtre s'ouvre aussitôt : les réglages et la liste des mods se lisent pendant l'animation d'ouverture.
    ready = Promise.all([loadLocal(), loadPack(sources)]).then(([, loaded]) => ({ pack } = loaded));
    createWindow();
    window.webContents.once('did-finish-load', async () => {
      await ready;
      refreshSkin();
      watchLauncher();
    });
    await ready;
    setInterval(() => lookForPack().catch(() => {}), CHECK_PACK);
  });
  app.on('window-all-closed', () => app.quit());
}
