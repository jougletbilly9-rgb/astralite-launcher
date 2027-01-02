'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { syncPack, needsUpdate, safeJoin, checkPack } = require('../src/core/pack');
const { ping, packet, varint, readVarint, splitAddress } = require('../src/core/ping');
const { saveProfile, addServer } = require('../src/core/official');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astralite-'));
  const bundledDir = path.join(dir, 'pack');
  const gameDir = path.join(dir, 'jeu');
  fs.mkdirSync(bundledDir);
  const file = (name, content, extra = {}) => {
    const src = crypto.randomUUID();
    fs.writeFileSync(path.join(bundledDir, src), content);
    const sha1 = crypto.createHash('sha1').update(content).digest('hex');
    return { path: name, src, sha1, size: Buffer.byteLength(content), policy: 'sync', variants: ['a'], ...extra };
  };
  const sync = (files) =>
    syncPack({ pack: { files }, variant: 'a', gameDir, sources: { bundledDir, cacheDir: path.join(dir, 'cache') } });
  const read = (name) => fs.readFileSync(path.join(gameDir, name), 'utf8');
  const exists = (name) => fs.existsSync(path.join(gameDir, name));
  return { file, sync, read, exists, gameDir };
}

test('un mod retiré du pack est supprimé, un fichier du joueur reste', async () => {
  const t = setup();
  await t.sync([t.file('mods/un.jar', '1'), t.file('mods/deux.jar', '2')]);
  fs.writeFileSync(path.join(t.gameDir, 'mods/perso.jar'), 'x');
  const result = await t.sync([t.file('mods/un.jar', '1')]);
  assert.deepEqual(result, { installed: 0, removed: 1 });
  assert.ok(t.exists('mods/un.jar') && t.exists('mods/perso.jar') && !t.exists('mods/deux.jar'));
});

test('une mise à jour est signalée seulement quand le pack a changé', async () => {
  const t = setup();
  const needs = (files) => needsUpdate({ pack: { files }, variant: 'a', gameDir: t.gameDir });
  const v1 = [t.file('mods/un.jar', 'v1'), t.file('config/a.toml', 'x'), t.file('options.txt', 'défaut', { policy: 'once' })];
  assert.equal(await needs(v1), false, 'jamais installé');
  await t.sync(v1);
  fs.writeFileSync(path.join(t.gameDir, 'config/a.toml'), 'réécrit par le jeu');
  fs.writeFileSync(path.join(t.gameDir, 'options.txt'), 'perso');
  assert.equal(await needs(v1), false, 'même pack');
  assert.equal(await needs([...v1, t.file('mods/autre.jar', 'z', { variants: ['b'] })]), false, 'autre version');
  assert.equal(await needs([...v1.slice(0, 2), t.file('options.txt', 'nouveau défaut', { policy: 'once' })]), false, 'réglage du joueur');
  assert.equal(await needs([...v1, t.file('mods/deux.jar', '2')]), true, 'mod ajouté');
  assert.equal(await needs(v1.slice(1)), true, 'mod retiré');
  const v2 = [t.file('mods/un.jar', 'v2'), ...v1.slice(1)];
  assert.equal(await needs(v2), true, 'mod changé');
  await t.sync(v2);
  assert.equal(await needs(v2), false, 'à jour');
});

test('un fichier abîmé ou mis à jour est remplacé', async () => {
  const t = setup();
  await t.sync([t.file('mods/un.jar', 'v1')]);
  fs.writeFileSync(path.join(t.gameDir, 'mods/un.jar'), 'cassé');
  await t.sync([t.file('mods/un.jar', 'v1')]);
  assert.equal(t.read('mods/un.jar'), 'v1');
  await t.sync([t.file('mods/un.jar', 'v2')]);
  assert.equal(t.read('mods/un.jar'), 'v2');
});

test("les réglages du joueur ne sont jamais écrasés, ni recréés s'il les supprime, ni effacés", async () => {
  const t = setup();
  const options = (text) => t.file('options.txt', text, { policy: 'once' });
  await t.sync([options('défaut')]);
  fs.writeFileSync(path.join(t.gameDir, 'options.txt'), 'perso');
  await t.sync([options('nouveau défaut')]);
  assert.equal(t.read('options.txt'), 'perso');
  await t.sync([]);
  assert.equal(t.read('options.txt'), 'perso');
});

test('si un fichier manque, le dossier de jeu reste intact', async () => {
  const t = setup();
  await t.sync([t.file('mods/un.jar', 'v1')]);
  const absent = { ...t.file('mods/x.jar', 'x'), src: 'inexistant' };
  await assert.rejects(t.sync([t.file('mods/un.jar', 'v2'), absent]));
  assert.equal(t.read('mods/un.jar'), 'v1');
});

test('le pack ne peut pas écrire hors du dossier du jeu', () => {
  for (const bad of ['../x', 'mods/../../x', 'C:\\Windows\\x', '/x', '']) assert.throws(() => safeJoin('C:\\jeu', bad), bad);
  assert.equal(safeJoin('C:\\jeu', 'mods/a.jar'), 'C:\\jeu\\mods\\a.jar');
  assert.throws(() => checkPack({ formatVersion: 2 }));
});

test('le vrai pack est cohérent', () => {
  const pack = checkPack(JSON.parse(fs.readFileSync(path.join(__dirname, '../pack/pack.json'), 'utf8')));
  for (const file of pack.files) {
    assert.match(file.sha1, /^[0-9a-f]{40}$/);
    assert.ok(file.src ? fs.existsSync(path.join(__dirname, '../pack', file.src)) : /^https:\/\/(edge\.forgecdn\.net|cdn\.modrinth\.com)\//.test(file.url), file.path);
    if (file.server) assert.ok(file.variants.length === pack.variants.length, `${file.path} est sur le serveur mais pas dans toutes les versions`);
  }
});

test('ping lit une réponse découpée en morceaux, et signale un serveur éteint', async () => {
  const json = Buffer.from(JSON.stringify({ players: { online: 3, max: 20 }, description: 'é'.repeat(300) }));
  const reply = packet(varint(0), varint(json.length), json);
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => {
      socket.write(reply.subarray(0, 1));
      setTimeout(() => socket.write(reply.subarray(1, 50)), 20);
      setTimeout(() => socket.write(reply.subarray(50)), 40);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  assert.deepEqual(await ping(`127.0.0.1:${port}`), { online: true, players: 3, max: 20 });
  await new Promise((r) => server.close(r));
  assert.deepEqual(await ping(`127.0.0.1:${port}`), { online: false });
});

test('varint et adresses', () => {
  for (const n of [0, 127, 128, 25565, 2097151]) assert.equal(readVarint(varint(n), 0)[0], n);
  assert.deepEqual(splitAddress('jeu.fr:25570'), { host: 'jeu.fr', port: 25570 });
});

function profiles(content) {
  const minecraftDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astralite-mc-'));
  const file = path.join(minecraftDir, 'launcher_profiles.json');
  if (content != null) fs.writeFileSync(file, content);
  const save = (extra = {}) =>
    saveProfile({ minecraftDir, gameDir: 'C:\\jeu', versionId: 'forge', ramGb: 8, label: 'Soft', icon: 'x', isRunning: async () => false, ...extra });
  return { save, file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('le profil est ajouté sans toucher aux autres, et une copie est gardée', async () => {
  const before = { profiles: { perso: { name: 'Perso', icon: 'Grass' } }, settings: { a: 1 }, version: 6 };
  const p = profiles(JSON.stringify(before));
  assert.equal(await p.save(), true);
  const { astralite, ...others } = p.read().profiles;
  assert.deepEqual(others, before.profiles);
  assert.deepEqual(p.read().settings, before.settings);
  assert.match(astralite.javaArgs, /^-Xmx8G /);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${p.file}.avant-astralite`, 'utf8')), before);
});

test('launcher officiel ouvert : refus si le profil change, accord sinon', async () => {
  const p = profiles('{"profiles":{}}');
  const isRunning = async () => true;
  await assert.rejects(p.save({ isRunning }), /Ferme/);
  assert.deepEqual(p.read(), { profiles: {} });
  await p.save();
  assert.equal(await p.save({ isRunning }), false);
  await assert.rejects(p.save({ isRunning, ramGb: 6 }), /Ferme/);
});

test('un fichier de profils illisible ou absent n’est jamais remplacé', async () => {
  const p = profiles('{cassé');
  await assert.rejects(p.save(), /illisible/);
  assert.equal(fs.readFileSync(p.file, 'utf8'), '{cassé');
  await assert.rejects(profiles(null).save(), /première fois/);
});

test('le serveur est ajouté une seule fois, en gardant ceux du joueur', () => {
  const first = addServer(null, { name: 'Ancien', address: 'a.fr' });
  const both = addServer(first, { name: 'Astralite', address: 'b.fr:25570' });
  assert.equal(both.readInt32BE(3 + 1 + 2 + 7 + 1), 2);
  assert.ok(both.includes('a.fr') && both.includes('b.fr:25570'));
  assert.equal(both.length, first.length + 1 + 2 + 4 + 2 + 9 + 1 + 2 + 2 + 2 + 10 + 1);
  assert.equal(addServer(both, { name: 'Astralite', address: 'b.fr:25570' }), both);
});
test('un Minecraft incomplet ou abîmé est retéléchargé avant Forge', async (t) => {
  const { installVanilla } = require('../src/core/game');
  const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
  const jar = 'contenu du jeu';
  const json = JSON.stringify({ downloads: { client: { url: 'https://exemple.test/jar', sha1: sha1(jar), size: jar.length } } });
  const pages = {
    'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json': JSON.stringify({ versions: [{ id: '1.20.1', url: 'https://exemple.test/json', sha1: sha1(json) }] }),
    'https://exemple.test/json': json,
    'https://exemple.test/jar': jar,
  };
  t.mock.method(globalThis, 'fetch', async (url) => new Response(pages[url]));
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'astralite-'));
  const base = path.join(dir, 'versions', '1.20.1', '1.20.1');
  await fsp.mkdir(path.dirname(base), { recursive: true });
  for (const damaged of ['contenu', 'contenu du jEU']) {
    await fsp.writeFile(`${base}.jar`, damaged);
    await fsp.writeFile(`${base}.json`, '{"down');
    await installVanilla(dir, '1.20.1');
    assert.equal(await fsp.readFile(`${base}.jar`, 'utf8'), jar);
  }
  await fsp.rm(dir, { recursive: true, force: true });
});

test('règles de Minecraft et noms de bibliothèques', () => {
  const { allowed, libraryKey } = require('../src/core/launch');
  assert.equal(allowed([{ action: 'allow', os: { name: 'osx' } }]), false);
  assert.equal(allowed([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }]), true);
  assert.equal(allowed([{ action: 'allow', features: { is_demo_user: true } }]), false);
  assert.notEqual(libraryKey('org.lwjgl:lwjgl:3.3.1'), libraryKey('org.lwjgl:lwjgl:3.3.1:natives-windows'));
});

test('connexion : jeu possédé, jeu non possédé, launcher non autorisé', async (t) => {
  const { minecraftSession } = require('../src/core/auth');
  const reply = (status, data = {}) => new Response(JSON.stringify(data), { status });
  let login = 200;
  let profile = 200;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('user.auth')) return reply(200, { Token: 'x' });
    if (url.includes('xsts')) return reply(200, { Token: 'y', DisplayClaims: { xui: [{ uhs: 'h' }] } });
    if (url.includes('login_with_xbox')) return reply(login, { access_token: 'jeton', expires_in: 86400 });
    return reply(profile, { id: 'abc', name: 'Joueur' });
  });
  assert.equal((await minecraftSession('client', 'ms')).name, 'Joueur');
  profile = 404;
  await assert.rejects(minecraftSession('client', 'ms'), /ne possède pas/);
  login = 403;
  await assert.rejects(minecraftSession('client', 'ms'), /pas encore autorisé/);
});

test('skin : adresse de Mojang en https, skin par défaut, adresse étrangère refusée', async (t) => {
  const { fetchSkin } = require('../src/core/skin');
  let textures = { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    if (!url.includes('sessionserver')) return new Response('image');
    return new Response(JSON.stringify({ properties: [{ name: 'textures', value: Buffer.from(JSON.stringify({ textures })).toString('base64') }] }));
  });
  assert.equal((await fetchSkin('id')).toString(), 'image');
  assert.equal(asked[1], 'https://textures.minecraft.net/texture/abc');
  textures = {};
  assert.equal(await fetchSkin('id'), null);
  textures = { SKIN: { url: 'https://exemple.fr/skin.png' } };
  await assert.rejects(fetchSkin('id'), /inattendue/);
});

test('les nouveautés viennent des envois du pack et des notes de version', () => {
  const { buildNews } = require('../src/core/news');
  const commit = (date, message) => ({ commit: { message, committer: { date } } });
  const release = (tag_name, published_at, body, draft = false) => ({ tag_name, published_at, body, draft, prerelease: false });
  const news = buildNews(
    [commit('2027-01-02T11:00:00Z', 'Corrige un plantage'), commit('2027-01-02T12:00:00Z', 'Pack : ajout de JEI\n\nCo-Authored-By: X')],
    [
      release('v0.9.0', '2027-01-06T12:00:00Z', 'Brouillon', true),
      release('v0.8.1', '2027-01-04T12:00:00Z', null),
      release('v0.8.0', '2027-01-03T12:00:00Z', 'Nouvelle icône.\r\n\r\n- **Son :** réglable\r\n\r\n**Installation :** télécharge `x.exe`'),
      release('v0.7.0', '2026-12-30T12:00:00Z', 'Ancien'),
    ],
  );
  assert.deepEqual(news, [
    { title: 'Launcher 0.8.1', date: '2027-01-04', items: [], summary: 'Launcher 0.8.1' },
    { title: 'Launcher 0.8.0', date: '2027-01-03', items: [{ text: 'Nouvelle icône.' }, { text: 'Son : réglable' }], summary: 'Nouvelle icône.' },
    { title: 'Modpack', date: '2027-01-02', items: [{ text: 'Ajout de JEI' }, { text: 'Corrige un plantage' }], summary: 'Ajout de JEI' },
  ]);
});

test('sans réseau, les dernières nouveautés connues restent affichées', async (t) => {
  const { fetchNews } = require('../src/core/news');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'astralite-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  const github = t.mock.method(globalThis, 'fetch', async (url) => Response.json(url.includes('pack.json')
    ? [{ commit: { message: 'Pack : test', committer: { date: '2027-01-02T12:00:00Z' } } }] : []));
  const news = await fetchNews('a/b', dir);
  assert.equal(news[0].summary, 'Test');
  github.mock.mockImplementation(async () => new Response('', { status: 403 }));
  assert.deepEqual(await fetchNews('a/b', dir), news);
  assert.deepEqual(await fetchNews('a/b', path.join(dir, 'vide')), []);
});

test('chaque photo des actualités est bien livrée avec le pack', () => {
  const pack = path.join(__dirname, '..', 'pack');
  const news = JSON.parse(fs.readFileSync(path.join(pack, 'news.json'), 'utf8'));
  for (const { items = [] } of news) for (const { image } of items) assert.ok(fs.existsSync(path.join(pack, image)), image);
});

test('Dynamic FPS ne saute aucune image hors focus (flashs blancs sous 15 images/s)', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../pack/pack.json'), 'utf8'));
  const file = pack.files.find((f) => f.path === 'config/dynamic_fps.json');
  assert.equal(file.policy, 'sync');
  assert.deepEqual(file.variants, pack.variants.map((v) => v.id));
  const data = fs.readFileSync(path.join(__dirname, '../pack', file.src));
  assert.equal(crypto.createHash('sha1').update(data).digest('hex'), file.sha1);
  assert.equal(data.length, file.size);
  assert.ok(JSON.parse(data).states.unfocused.frame_rate_target >= 15);
});

test('les mods ajoutés par lien (JEI) sont dans le pack, pour toutes les versions', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '../pack/pack.json'), 'utf8'));
  const { downloads } = JSON.parse(fs.readFileSync(path.join(__dirname, '../tools/pack.config.json'), 'utf8'));
  for (const { name, ...link } of downloads) {
    const expected = { path: `mods/${name}`, ...link, policy: 'sync', variants: pack.variants.map((v) => v.id) };
    assert.deepEqual(pack.files.find((f) => f.path === expected.path), expected);
  }
});

test("l'interface ne cite que des fichiers et des appels qui existent", () => {
  const ui = path.join(__dirname, '..', 'src', 'ui');
  const read = (name) => fs.readFileSync(path.join(ui, name), 'utf8');
  const html = read('index.html');
  const scripts = read('app.js') + read('ouverture.js');
  const cited = [...html.matchAll(/(?:src|href|poster)="([^"]+)"/g), ...scripts.matchAll(/src: '([^']+)'/g), ...read('style.css').matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(cited.includes('logo.webp') && cited.includes('ouverture.js'));
  for (const name of cited) assert.ok(fs.existsSync(path.join(ui, name)), name);
  const preload = fs.readFileSync(path.join(ui, '..', 'preload.js'), 'utf8');
  const list = (name) => preload.match(new RegExp(`${name} = \\[(.*?)\\]`))[1].match(/[\w-]+/g);
  for (const [, event] of scripts.matchAll(/launcher\.on\('([\w-]+)'/g)) assert.ok(list('EVENTS').includes(event), event);
  for (const [, call] of scripts.matchAll(/launcher\.(?!on\()(\w+)\(/g)) assert.ok(list('CALLS').includes(call), call);
});
