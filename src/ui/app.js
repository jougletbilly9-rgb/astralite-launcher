'use strict';
const $ = (id) => document.getElementById(id);
let state;
let preparing = false;
let updating = false; // la préparation en cours est une mise à jour, sans lancement

function notify(text, action) {
  $('notice-text').textContent = text;
  $('notice-action').hidden = !action;
  if (action) {
    $('notice-action').textContent = action.label;
    $('notice-action').onclick = action.run;
  }
  $('notice').hidden = false;
}

const guard = (task) => async (...args) => {
  try {
    await task(...args);
  } catch (error) {
    notify(error.message);
  }
};

const selected = () => state.variants.find((v) => v.id === state.variant);
const hasUpdate = () => Boolean(state.launcherUpdate || selected().outdated);

function renderVariants() {
  document.querySelectorAll('.variant').forEach((node) => node.remove());
  for (const variant of state.variants) {
    const label = document.createElement('label');
    label.className = 'variant';
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'variant', value: variant.id });
    input.checked = variant.id === state.variant;
    input.addEventListener('change', guard(async () => {
      state.variant = variant.id;
      renderRam();
      renderPlay();
      await launcher.selectVariant(variant.id);
    }));
    const name = Object.assign(document.createElement('strong'), { textContent: variant.name });
    const description = Object.assign(document.createElement('span'), { textContent: variant.description });
    label.append(input, name, description);
    $('variants').append(label);
  }
}

function renderRam() {
  const variant = selected();
  $('ram').max = state.maxRamGb;
  $('ram').value = variant.ramGb;
  $('ram-hint').textContent = `${variant.defaultRamGb} Go conseillés pour ${variant.name}, ton PC en a ${state.totalRamGb}`;
  showRam();
}

function showRam() {
  $('ram-value').textContent = `${$('ram').value} Go`;
  fillSlider($('ram'));
}

function fillSlider(slider) {
  slider.style.setProperty('--rempli', `${((slider.value - slider.min) / (slider.max - slider.min)) * 100}%`);
}

function renderPlay() {
  $('play').disabled = preparing || state.playing;
  $('play').textContent = preparing ? (updating ? 'Mise à jour…' : 'Préparation…') : state.playing ? 'Jeu en cours' : hasUpdate() ? 'Mettre à jour' : 'Jouer';
  renderAccount();
  $('ram').disabled = preparing;
  document.querySelectorAll('.variant input').forEach((input) => (input.disabled = preparing));
}

function renderAccount() {
  const { account } = state;
  $('login').hidden = !state.direct || Boolean(account);
  $('profile').hidden = !state.direct || !account;
  $('login').disabled = $('profile').disabled = preparing;
  if (!account || preparing) $('account').hidePopover();
  $('profile-name').textContent = account?.name ?? '';
  $('head').hidden = !account?.skin;
  if (account?.skin) drawHead(account.skin).catch(() => ($('head').hidden = true));
}

/** Dessine le visage du skin, puis sa deuxième couche (casque, cheveux, lunettes). */
async function drawHead(skin) {
  const image = new Image();
  // Pas image.decode() : il peut rester en attente tant que la fenêtre est cachée.
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = reject;
    image.src = skin;
  });
  const pen = $('head').getContext('2d', { willReadFrequently: true });
  const layer = (x) => {
    pen.clearRect(0, 0, 8, 8);
    pen.drawImage(image, x, 8, 8, 8, 0, 0, 8, 8);
    return pen.getImageData(0, 0, 8, 8);
  };
  // Comme dans le jeu, la deuxième couche d'un ancien skin sans transparence est ignorée : elle cacherait le visage.
  const solid = image.height === 32 && layer(40).data.every((value, i) => i % 4 !== 3 || value === 255);
  layer(8);
  if (!solid) pen.drawImage(image, 40, 8, 8, 8, 0, 0, 8, 8);
}

async function renderServer() {
  const line = $('server');
  if (!state.server.address) {
    line.textContent = 'Le serveur ouvrira bientôt';
    return;
  }
  const status = await launcher.ping().catch(() => ({ online: false }));
  line.className = `server ${status.online ? 'online' : 'offline'}`;
  const players = status.players > 1 ? 'joueurs' : 'joueur';
  line.textContent = status.online ? `Serveur en ligne, ${status.players} ${players} sur ${status.max}` : 'Serveur hors ligne';
}

// La dernière nouvelle tient sur une ligne de l'accueil ; elle et le bouton « i » ouvrent la fenêtre complète.
async function renderNews() {
  const news = await launcher.news().catch(() => []);
  const make = (tag, props, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const day = ({ date }) => make('time', { dateTime: date }, new Date(`${date}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }));
  const item = ({ name, text, image }) => make('li', {}, ...(image ? [make('img', { src: image, alt: '' })] : []), make('p', {}, ...(name ? [make('strong', {}, name)] : []), text));
  $('news-list').replaceChildren(...news.map((entry) => make('article', {},
    make('h3', {}, entry.title), day(entry), ...(entry.text ? [make('p', {}, entry.text)] : []), make('ul', {}, ...entry.items.map(item)))));
  if (!news.length) $('news-list').textContent = 'Rien de nouveau pour le moment';
  $('news-line').hidden = !news.length;
  if (news.length) $('news-line').replaceChildren(make('strong', {}, 'Nouveautés'), make('span', {}, news[0].summary ?? news[0].title), day(news[0]));
}

$('ram').addEventListener('input', showRam);
$('ram').addEventListener('change', guard(async () => {
  selected().ramGb = Number($('ram').value);
  await launcher.setRam(state.variant, $('ram').value);
}));

function showSound() {
  const percent = Number($('son').value);
  $('son-value').textContent = percent ? `${percent} %` : 'Coupé';
  fillSlider($('son'));
  $('fond').volume = (percent / 100) ** 2; // l'oreille n'entend pas en ligne droite : au carré, 50 % sonne comme la moitié
  $('fond').muted = !percent;
}
$('son').value = localStorage.getItem('son') ?? 50;
$('son').addEventListener('input', () => {
  localStorage.setItem('son', $('son').value);
  showSound();
});
showSound();

$('folder').addEventListener('click', guard(() => launcher.openFolder(state.variant)));
$('notice-close').addEventListener('click', () => ($('notice').hidden = true));

async function login() {
  $('play').disabled = $('login').disabled = true;
  try {
    const next = await launcher.login();
    if (next) state = next;
  } finally {
    if ($('login-dialog').open) $('login-dialog').close();
    renderPlay();
  }
}

$('login').addEventListener('click', guard(async () => {
  $('notice').hidden = true;
  await login();
}));
$('login-cancel').addEventListener('click', () => $('login-dialog').close());
$('login-dialog').addEventListener('close', () => launcher.cancelLogin());
$('logout').addEventListener('click', guard(async () => {
  state = await launcher.logout();
  renderPlay();
}));

const offerLauncher = (version) => notify(`La mise à jour ${version} du launcher n'a pas abouti. Tu peux jouer quand même.`, { label: 'Réessayer', run: () => start(true) });

/** « Jouer », ou « Mettre à jour » quand il y a du nouveau. */
const start = guard(async (retry = false) => {
  if (preparing || state.playing) return;
  $('notice').hidden = true;
  updating = retry || hasUpdate();
  if (state.direct && !state.account && !updating) {
    await login();
    if (!state.account) return;
  }
  preparing = true;
  renderPlay();
  if (updating) loading.title = 'Mise à jour';
  // Le panneau n'apparaît que si la préparation dure : un jeu déjà à jour ne fait pas clignoter la fenêtre.
  const waiting = setTimeout(() => showLoading(), 1200);
  try {
    if (updating) {
      const { failed } = await launcher.update(state.variant, retry);
      return failed ? offerLauncher(failed) : notify('Mise à jour installée. Tu peux jouer.');
    }
    const { updated } = await launcher.play(state.variant);
    if (updated) notify('Mise à jour installée. Tu peux jouer.');
    else if (!state.direct) notify("Le launcher officiel s'ouvre. Choisis le profil « Astralite » à côté du bouton Jouer, puis lance le jeu.");
  } finally {
    clearTimeout(waiting);
    await hideLoading();
    preparing = updating = false;
    state = await launcher.state(); // la session a pu expirer pendant la préparation
    renderPlay();
  }
});
$('play').addEventListener('click', () => start());

// Panneau de téléchargement, commun à la préparation du jeu et aux mises à jour.
const loading = { title: 'Préparation du jeu', step: '', fraction: 0, done: 0, total: 0 };
let sample; // début de l'étape en cours, pour estimer le temps restant

function remaining({ step, done, total }) {
  if (!total || done >= total) return '';
  if (sample?.step !== step || sample.total !== total) sample = { step, total, done, at: Date.now() };
  const mo = (bytes) => Math.round(bytes / 2 ** 20);
  const size = `${mo(done)} Mo sur ${mo(total)} Mo`;
  const seconds = (Date.now() - sample.at) / 1000;
  if (seconds < 2 || done <= sample.done) return size;
  const left = ((total - done) * seconds) / (done - sample.done);
  return `${size}, encore ${left < 90 ? `${Math.max(5, Math.ceil(left / 5) * 5)} secondes` : `${Math.ceil(left / 60)} minutes`} environ`;
}

function renderLoading() {
  if (!$('blocks').children.length) $('blocks').append(...Array.from({ length: 20 }, () => document.createElement('i')));
  const percent = Math.floor(loading.fraction * 100);
  $('loading-title').textContent = loading.title;
  $('loading-percent').textContent = `${percent} %`;
  $('blocks').setAttribute('aria-valuenow', percent);
  [...$('blocks').children].forEach((block, i) => block.classList.toggle('posed', i < Math.floor(percent / 5)));
  $('loading-step').textContent = loading.step;
  $('loading-detail').textContent = remaining(loading);
}

function showLoading() {
  if (!$('loading').hidden) return;
  document.body.classList.add('busy');
  $('settings').hidePopover();
  $('news').hidePopover();
  $('loading').hidden = false;
  renderLoading();
  launcher.compact(true).catch(() => {});
}

async function hideLoading() {
  Object.assign(loading, { title: 'Préparation du jeu', step: '', fraction: 0, done: 0, total: 0 });
  if ($('loading').hidden) return;
  $('loading').hidden = true;
  document.body.classList.remove('busy');
  await launcher.compact(false).catch(() => {});
}

launcher.on('progress', ({ label, fraction, done, total }) => {
  Object.assign(loading, { step: label, fraction, done, total });
  renderLoading();
});

launcher.on('outdated', () => notify("Impossible de vérifier les mises à jour des mods : le launcher n'arrive pas à joindre GitHub. Le serveur pourrait refuser ta connexion."));

launcher.on('updates', async () => {
  const { variants, launcherUpdate } = await launcher.state();
  if (!state || preparing) return;
  state.launcherUpdate = launcherUpdate;
  for (const variant of state.variants) variant.outdated = variants.find((v) => v.id === variant.id)?.outdated;
  renderPlay();
  renderNews();
});

launcher.on('login-code', ({ code }) => {
  $('login-code').textContent = code;
  if (!$('login-dialog').open) $('login-dialog').showModal();
});

launcher.on('account', (account) => {
  if (!state) return;
  state.account = account;
  renderAccount();
});

launcher.on('game', ({ playing, crashed }) => {
  state.playing = playing;
  renderPlay();
  if (crashed) {
    notify("Minecraft s'est fermé à cause d'une erreur. Le journal aide à trouver la cause.", {
      label: 'Ouvrir le journal',
      run: guard(() => launcher.openFolder('logs')),
    });
  }
});

launcher.on('update', ({ version }) => offerLauncher(version));

guard(async () => {
  state = await launcher.state();
  $('settings-button').disabled = false;
  renderVariants();
  renderRam();
  $('version').textContent = `Launcher ${state.version}, Minecraft ${state.minecraft}`;
  renderPlay();
  renderServer();
  renderNews();
  setInterval(renderServer, 60000);
})();

// La vidéo, son compris, s'arrête dès que la fenêtre n'est plus au premier plan, pour laisser le PC au jeu.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let opened = false; // l'ouverture est muette : la vidéo et son son attendent sa fin
function animate() {
  const moving = opened && document.hasFocus() && !reduced.matches;
  if (moving) $('fond').play().catch(() => {});
  else $('fond').pause();
}
for (const event of ['focus', 'blur']) window.addEventListener(event, animate);
reduced.addEventListener('change', animate);
ouverture.terminee.then(() => {
  opened = true;
  animate();
});
