# Guide du launcher Astralite

## 1. Mettre les fichiers sur GitHub

1. Crée un compte sur https://github.com, puis un dépôt **public**, par exemple `astralite-launcher`.
2. Envoie-y ce dossier, avec GitHub Desktop par exemple. `node_modules`, `dist`, `serveur` et `.cache` sont exclus automatiquement.
3. Dans `src/config.json`, écris `"githubRepo": "ton-pseudo/astralite-launcher"`.

Le launcher lira alors le dossier `pack/` de la branche `main`. Le dépôt étant public, tout le monde peut télécharger ton mod Astralite.

## 2. Comment les joueurs se connectent

Au premier clic sur Jouer, une page Microsoft s'ouvre et le launcher affiche un code à y coller. Ensuite le launcher garde la session, chiffrée sur le PC, et lance Minecraft directement. Le launcher officiel n'est plus nécessaire.

- Le compte doit posséder Minecraft: Java Edition.
- La tête et le pseudo du joueur sont en haut à gauche. Un clic dessus ouvre « Se déconnecter ».
- L'accès à l'API de Minecraft dépend de l'application Microsoft indiquée dans `src/config.json` (`microsoftClientId`). Avec `"directLaunch": false`, le launcher repasse par le launcher officiel.

## 3. Ouvrir le serveur

Le dossier `serveur/` contient Java 17, Forge et les mods communs aux deux versions.

1. Lis le contrat de Minecraft (https://aka.ms/MinecraftEULA). Si tu l'acceptes, écris `eula=true` dans `serveur/eula.txt`.
2. Lance `Demarrer le serveur.bat`. Chez un hébergeur, choisis Forge 1.20.1-47.4.32 et envoie les dossiers `mods` et `config`, ainsi que `server.properties`.
3. La liste blanche est activée. Pour autoriser un joueur, tape dans la console : `whitelist add Pseudo`.
4. Ports à ouvrir : **25565 en TCP** pour le jeu, **24454 en UDP** pour le chat vocal.
5. Écris l'adresse du serveur dans `tools/pack.config.json` (`server.address`), puis lance `npm run pack`.

## 4. Changer les mods

1. Modifie l'instance `ta mere` dans CurseForge.
2. Un mod purement visuel doit être ajouté à `detailOnly` dans `tools/pack.config.json`. Un mod client utile aux deux versions va dans `clientOnly`. Tous les autres vont partout, serveur compris.
3. Lance `npm run pack`, puis `npm run server` pour mettre à jour le serveur.
4. Envoie le dossier `pack/` sur GitHub. Chez les joueurs, « Jouer » devient « Mettre à jour » en cinq à dix minutes, même si le launcher est déjà ouvert. Ce bouton installe les mods sans lancer le jeu.
5. Mets les mêmes mods sur le serveur **au même moment** : il refuse les joueurs dont les mods n'ont pas la même version que les siens, avec le message « Connexion refusée : mise à jour disponible ». Il compare la version écrite dans chaque mod : augmente-la à chaque changement. En cas de problème, mets `refuser_les_anciennes_versions = false` dans `config/astralite_moderation-common.toml` sur le serveur.

### Les nouveautés

La fenêtre « Nouveautés » se remplit toute seule, à chaque ouverture du launcher, à partir de GitHub :

- **Modpack** : chaque envoi sur `main` qui change `pack/pack.json`. Le texte affiché est la première ligne du message de l'envoi, sans « Pack : ».
- **Launcher** : chaque *release* publiée, avec le texte de sa note jusqu'à la ligne « Installation » ou « Télécharge ».

Écris donc ces textes pour les joueurs, par exemple `Pack : ajout de JEI, pour voir les recettes`.

Pour une annonce avec des photos, ajoute un article dans `pack/news.json` : il s'affiche avec les autres, à sa date.

### Le salon « patch » du Discord

Le bot du serveur annonce seul chaque mise à jour de ce dépôt, quel que soit son auteur :

- **Pack et `pack/patch.md`** : quelques secondes après la réouverture du serveur. Envoie donc tout sur GitHub **avant** de redémarrer. Un envoi fait dans les 15 minutes après la réouverture est encore annoncé ; plus tard, il attend le prochain démarrage.
- **Launcher** : 1 à 3 minutes après la publication de la *release*, sans redémarrage.

Pas de redémarrage prévu ? En jeu, un opérateur tape `/patch` pour voir ce qui attend, puis clique sur **[Envoyer]** (ou tape `/patch envoyer`).

Voici ce qu'il publie :

- **Pack** : le même texte que dans « Nouveautés », avec la liste des mods ajoutés, mis à jour et retirés.
- **Launcher** : la note de la *release*, jusqu'à la ligne « Installation » ou « Télécharge ».

Pour un message plus détaillé, remplace le contenu de `pack/patch.md` et envoie-le en même temps que `pack/pack.json` : le bot le publie tel quel, à la place du sien. Ce fichier sert aussi à annoncer un changement fait seulement sur le serveur, que le bot ne voit pas : envoie-le alors tout seul.

Le bot ne travaille que si le serveur est allumé.

## 5. Publier le launcher

1. Augmente `version` dans `package.json`.
2. Lance `npm run dist`.
3. Crée une *release* GitHub nommée `v` suivi de la version, avec une note qui dit ce qui change (elle s'affiche dans « Nouveautés »), et le `.exe`, le `.blockmap` et `latest.yml` du dossier `dist/`.

Chez les joueurs, « Jouer » devient « Mettre à jour » en quelques minutes, ou dès qu'ils ferment le jeu. Rien ne s'installe avant leur clic ; le launcher se rouvre ensuite tout seul. L'installateur n'étant pas signé, Windows affiche un avertissement au premier lancement.

## Commandes

| Commande | Effet |
| --- | --- |
| `npm start` | Ouvre le launcher |
| `npm test` | Lance les tests |
| `npm run pack` | Régénère la liste des fichiers du pack |
| `npm run server` | Met à jour le dossier du serveur |
| `npm run dist` | Crée l'installateur |

Chez les joueurs, tout est rangé dans `%APPDATA%\.astralite`.
