'use strict';
// L'ouverture : des éclats de cristal traversent la galaxie et forment le logo, puis l'accueil apparaît. 2,5 secondes, sans son.
// Tout bouge par transform, opacity et filter : la carte graphique s'en charge, et l'animation reste fluide pendant que le launcher charge.
const ouverture = (() => {
  const DUREE = 2500;
  const LOGO = { largeur: 2000, hauteur: 857, x: 88, y: 246, w: 1822, h: 392 }; // le dessin dans l'image, sans ses bords vides
  const COLONNES = 20;
  const LIGNES = 4;
  const scene = document.getElementById('ouverture');
  const accueil = document.querySelectorAll('header, main, footer');
  const animations = []; // préparées à l'arrêt, puis lancées ensemble quand la fenêtre apparaît
  const animer = (node, images, options) => {
    const animation = node.animate(images, { fill: 'both', ...options });
    animation.pause();
    animations.push(animation);
    return animation;
  };

  /** Toujours les mêmes hasards : l'ouverture a été réglée une fois pour toutes. */
  function hasard(graine) {
    let s = graine;
    return () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
  }

  /** La grille de points, un peu bousculée, découpée en triangles qui se recouvrent exactement. */
  function eclats(alea = hasard(7)) {
    const points = [];
    for (let j = 0; j <= LIGNES; j++) {
      for (let i = 0; i <= COLONNES; i++) {
        const bord = (n, max) => n === 0 || n === max;
        points.push([
          LOGO.x + (LOGO.w * (i + (bord(i, COLONNES) ? 0 : (alea() - 0.5) * 0.7))) / COLONNES,
          LOGO.y + (LOGO.h * (j + (bord(j, LIGNES) ? 0 : (alea() - 0.5) * 0.7))) / LIGNES,
        ]);
      }
    }
    const triangles = [];
    for (let j = 0; j < LIGNES; j++) {
      for (let i = 0; i < COLONNES; i++) {
        const a = j * (COLONNES + 1) + i;
        const [b, c, d] = [a + 1, a + COLONNES + 1, a + COLONNES + 2];
        for (const t of alea() < 0.5 ? [[a, b, c], [b, d, c]] : [[a, b, d], [a, d, c]]) triangles.push(t.map((n) => points[n]));
      }
    }
    return triangles;
  }

  const element = (classe, style = {}) => {
    const node = document.createElement('i');
    node.className = classe;
    Object.assign(node.style, style);
    return node;
  };

  /** Une couche d'étoiles, dessinée une seule fois ; c'est la couche entière qui avance. */
  function etoiles(nombre, taille, alea) {
    const toile = document.createElement('canvas');
    toile.className = 'etoiles';
    toile.width = 1600;
    toile.height = 1000;
    const crayon = toile.getContext('2d');
    for (let n = 0; n < nombre; n++) {
      const rayon = taille * (0.4 + alea());
      crayon.globalAlpha = 0.35 + 0.65 * alea();
      crayon.fillStyle = ['#ffffff', '#bff4ff', '#dcc8ff'][Math.floor(alea() * 3)];
      crayon.beginPath();
      crayon.arc(alea() * 1600, alea() * 1000, rayon, 0, 7);
      crayon.fill();
    }
    return toile;
  }

  function logo(echelle, alea) {
    const cadre = element('logo', { width: `${LOGO.largeur * echelle}px`, height: `${LOGO.hauteur * echelle}px` });
    for (const triangle of eclats()) {
      const [cx, cy] = [0, 1].map((axe) => triangle.reduce((somme, p) => somme + p[axe], 0) / 3);
      // Chaque éclat déborde d'un demi-pixel : sans cela, des traits apparaîtraient entre eux.
      const large = triangle.map(([x, y]) => {
        const loin = Math.hypot(x - cx, y - cy);
        return [x + ((x - cx) / loin) * (0.8 / echelle), y + ((y - cy) / loin) * (0.8 / echelle)];
      });
      const [x0, y0] = [0, 1].map((axe) => Math.min(...large.map((p) => p[axe])));
      const [x1, y1] = [0, 1].map((axe) => Math.max(...large.map((p) => p[axe])));
      const eclat = element('eclat', {
        left: `${x0 * echelle}px`,
        top: `${y0 * echelle}px`,
        width: `${(x1 - x0) * echelle}px`,
        height: `${(y1 - y0) * echelle}px`,
        backgroundSize: `${LOGO.largeur * echelle}px`,
        backgroundPosition: `${-x0 * echelle}px ${-y0 * echelle}px`,
        clipPath: `polygon(${large.map(([x, y]) => `${(x - x0) * echelle}px ${(y - y0) * echelle}px`).join(',')})`,
      });
      // Ils arrivent de tout autour, et se posent de gauche à droite.
      const angle = Math.atan2(cy - LOGO.hauteur / 2, (cx - LOGO.largeur / 2) * 0.45) + (alea() - 0.5) * 1.5;
      const loin = 380 + 520 * alea();
      const depart = `translate3d(${Math.cos(angle) * loin}px, ${Math.sin(angle) * loin * 0.75}px, ${-700 + 1150 * alea()}px) rotate3d(${alea() - 0.5}, ${alea() - 0.5}, ${alea() * 0.6}, ${280 + 300 * alea()}deg) scale(.55)`;
      const retard = 60 + 420 * ((cx - LOGO.x) / LOGO.w) + 130 * alea();
      animer(eclat, [{ transform: depart, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 850, delay: retard, easing: 'cubic-bezier(.16, .84, .3, 1)' });
      animer(eclat, [{ filter: 'brightness(1.5)' }, { filter: 'brightness(2.4)', offset: 0.3 }, { filter: 'brightness(1)' }], { duration: 620, delay: retard + 520, easing: 'ease-out' });
      cadre.append(eclat);
    }
    const entier = Object.assign(document.createElement('img'), { src: 'logo.webp', alt: '' });
    animer(entier, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay: 1480 });
    // L'étoile du « i » s'allume quand le logo est entier.
    const etoile = element('etoile', { left: `${1420 * echelle}px`, top: `${272 * echelle}px` });
    animer(etoile, [{ transform: 'scale(0) rotate(-60deg)', opacity: 0 }, { transform: 'scale(1) rotate(0deg)', opacity: 1, offset: 0.4 }, { transform: 'scale(.35) rotate(20deg)', opacity: 0 }], { duration: 760, delay: 1320, easing: 'ease-out' });
    cadre.append(entier, etoile);
    animer(cadre, [{ transform: 'scale(.97)' }, { transform: 'scale(1)', offset: 0.55, easing: 'ease-in' }, { transform: 'scale(1.05)' }], { duration: DUREE, easing: 'ease-out' });
    return cadre;
  }

  /** Tout est en place et déjà dessiné avant que la fenêtre n'apparaisse : elle s'ouvre sur un ciel immobile, sans attente. */
  function preparer() {
    const alea = hasard(11);
    const echelle = Math.min(innerWidth * 0.8, 1150) / LOGO.w;
    const [loin, pres] = [etoiles(420, 1, alea), etoiles(70, 2, alea)];
    animer(loin, [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }], { duration: DUREE, easing: 'ease-out' });
    animer(pres, [{ transform: 'scale(1)' }, { transform: 'scale(1.45)' }], { duration: DUREE, easing: 'ease-out' });
    const nebuleuse = element('nebuleuse');
    animer(nebuleuse, [{ transform: 'scale(1) rotate(0deg)', opacity: 0.55 }, { transform: 'scale(1.16) rotate(5deg)', opacity: 1 }], { duration: DUREE, easing: 'ease-out' });
    const eclair = element('eclair');
    animer(eclair, [{ transform: 'scale(.3)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.85, offset: 0.25 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 900, delay: 1180, easing: 'ease-out' });
    scene.replaceChildren(nebuleuse, loin, pres, eclair, logo(echelle, alea));
    animer(scene, [{ opacity: 1 }, { opacity: 0 }], { duration: 520, delay: DUREE - 520, easing: 'ease-in-out' });
  }

  let commencee = false;
  const terminee = new Promise((resolve) => {
    const fin = () => {
      scene.remove();
      for (const partie of accueil) partie.inert = false;
      resolve();
    };
    // Windows réglé sur « sans animations » : l'accueil apparaît tout de suite.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return fin();
    for (const partie of accueil) partie.inert = true;
    preparer();
    const commencer = () => {
      if (commencee) return;
      commencee = true;
      for (const animation of animations) animation.play();
      animations.at(-1).finished.then(fin, fin); // la dernière est le fondu vers l'accueil
      // Une fenêtre réduite pendant l'ouverture ne doit jamais rester bloquée dessus.
      setTimeout(fin, DUREE + 1500);
    };
    launcher.on('shown', commencer);
    setTimeout(commencer, 1000);
  });
  return { terminee };
})();
