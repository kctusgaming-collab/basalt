# Basalt

Launcher Minecraft Java pour Mac et Windows : instances séparées, Fabric, Forge, NeoForge, Quilt, et contenu de [Modrinth](https://modrinth.com) et de [CurseForge](https://www.curseforge.com/minecraft).

- **Contenu :** mods, modpacks, textures et shaders, dans la version de ton choix, avec leurs dépendances et leurs mises à jour, que l'on peut annuler
- **Modpacks :** passage à la version suivante en un clic, en gardant tes mondes, tes réglages et les mods que tu as ajoutés
- **Changement de version** de Minecraft ou de loader, avec les mods adaptés, et retour en arrière possible
- **Listes de mods :** tes mods préférés dans une liste, ajoutés d'un coup à n'importe quelle instance dans la bonne version
- **Mes mondes :** tous tes mondes sur une page, avec leur taille et leur dernière sauvegarde
- **Mondes :** sauvegarde, restauration, lancement direct (Minecraft 1.20 et plus)
- **Captures** de toutes les instances réunies, à voir en grand, à recadrer ou à mettre en décor, **journal** et explication des plantages courants, avec le mod en cause à désactiver en un clic
- **Import** des instances de Modrinth App, Prism Launcher, MultiMC, CurseForge, ATLauncher, GDLauncher et du launcher officiel
- **Partage :** import et export de modpacks `.mrpack`, copie d'instance, glisser-déposer
- **Rangement :** favoris, groupes, place prise sur le disque et nettoyage des fichiers inutiles
- **Jouer en Rust (expérimental) :** ouvre une copie d'un monde avec [Horizon](https://github.com/horizon-rust/horizon), que Basalt installe après avoir vérifié sa signature, et convertit ce qui peut l'être dans tes mods, et accepte les mods `.hmod` déposés dans la fenêtre ; à activer dans les réglages avancés
- **Arrêter à tout moment :** le lancement du jeu s'interrompt dès le clic, même pendant les téléchargements
- **Changer d'ordinateur :** tout Basalt (instances, mondes, mods perso, skins, listes et réglages) dans un seul fichier, à importer sur un autre Mac ou PC ; le compte et les clés n'y sont pas
- **Mods perso :** un projet par mod personnel, avec ses versions lues dans les `.jar`, installé et mis à jour dans les instances, à partager avec un autre joueur dans un fichier `.basalt`, ou relié à un dépôt GitHub dont les nouvelles versions arrivent toutes seules, et publié sur Modrinth depuis Basalt, qui crée aussi sa page
- **Serveurs :** tes serveurs préférés avec les joueurs en ligne, à rejoindre dans l'instance choisie ; reprise de ceux déjà enregistrés dans Minecraft
- **Héberger un serveur :** vanilla, Fabric, Forge, NeoForge ou Quilt, à partir d'une instance ou de zéro ; console, joueurs, réglages, mods, mondes, sauvegardes, et ouverture de la box par UPnP
- **Gérer le serveur sans y penser :** plugins avec Paper, règles du monde, redémarrage après un plantage, sauvegardes pendant le jeu, arrêt quand il est vide
- **Trouver le mod qui fait planter :** Basalt désactive les mods par moitié jusqu'au coupable
- **Inviter un ami :** un seul fichier `.basalt` avec l'instance, ses mods et le serveur à rejoindre
- **Partage continu :** une instance tenue à jour chez tes amis par ton Google Drive, ton Dropbox ou un dossier synchronisé ; chacun voit ce qui change et l'accepte en un clic
- **Mêmes réglages partout :** touches, volume et sensibilité repris d'une instance à l'autre, si tu le choisis
- **Statut Discord :** tes amis voient à quelle instance tu joues, sauf si tu le coupes dans les réglages
- **Recherche rapide :** Cmd+K ou Ctrl+K pour les instances, les serveurs, les pages et les mods ; clic droit sur une instance dans toutes les interfaces
- **Statistiques :** temps de jeu par semaine, records et instances les plus jouées
- **Sauvegardes régulières :** mondes sauvegardés chaque jour ou chaque semaine, avec une copie dans le dossier de ton choix
- **Alertes :** Basalt prévient quand un serveur rouvre ou se remplit
- **Rangement :** instances à déplacer à la souris (ou avec Alt et une flèche) dans toutes les interfaces
- **Skins :** collection en 3D à tourner à la souris, galerie de la communauté (MineSkin) et skin de n'importe quel joueur par son pseudo, à porter en un clic avec un compte connecté, ou par le launcher officiel
- **Trois interfaces** au choix dans les réglages : Panorama, Atelier (un tableau, avec une barre en noms ou en logos) et Orgues (hexagones à personnaliser d'un clic droit)
- **Premier lancement guidé**, et un « ? » qui explique les mots difficiles
- **Écran des nouveautés** après chaque mise à jour
- **Apparence :** thème clair ou sombre, cinq couleurs, icônes personnalisées, en français ou en anglais

**➜ [Télécharger Basalt](dist/README.md)**

*Basalt is a free and open source Minecraft Java launcher for Mac and Windows: separate instances, mods and modpacks from Modrinth and CurseForge, skins, and self-hosted servers. The app is available in English and French.*

Projet indépendant, non affilié à Mojang, Microsoft ou Modrinth.

## Installer sur Mac (macOS 13 ou plus)

1. Dans le dossier [dist](dist/README.md), prends le `.dmg`. Il convient aux puces Apple et aux processeurs Intel.
2. Ouvre-le, puis glisse **Basalt** dans **Applications**.
3. L'application n'est pas validée par Apple (il faut un compte développeur payant), donc macOS la bloque au premier lancement. Ouvre **Réglages Système > Confidentialité et sécurité** et clique sur **Ouvrir quand même**, ou lance :

```bash
xattr -cr /Applications/Basalt.app
```

Ne fais cela que pour une application dont tu connais la provenance. Une seule fois suffit : Basalt installe ensuite ses mises à jour lui-même.

Si Basalt ne s'ouvre pas, le fichier `~/Library/Application Support/Basalt/demarrage.log` indique où il s'est arrêté.

Sur puce Apple, les versions de Minecraft avant la 1.19 ont besoin de Rosetta. S'il manque :

```bash
softwareupdate --install-rosetta
```

## Installer sur Windows

Prends l'installateur dans le dossier [dist](dist/README.md). Si SmartScreen s'affiche, clique sur **Informations complémentaires**, puis **Exécuter quand même**.

## Désinstaller

- **Windows :** Paramètres > Applications > Applications installées > Basalt > Désinstaller.
- **Mac :** mets **Basalt** à la corbeille depuis le dossier Applications.

Tes instances et tes mondes restent sur l'ordinateur. Pour les effacer aussi, supprime le dossier `Basalt` dans `%APPDATA%` (Windows) ou `~/Library/Application Support` (Mac).

## CurseForge

CurseForge demande une clé personnelle et gratuite :

1. Connecte-toi sur [console.curseforge.com](https://console.curseforge.com/) et crée une clé d'API.
2. Dans Basalt, ouvre **Réglages**, colle-la dans **Clé CurseForge**, puis clique sur **Activer**.

La clé reste chiffrée sur ton ordinateur. Certains auteurs réservent leurs fichiers au site de CurseForge : Basalt te donne alors le lien, et tu déposes le fichier dans la fenêtre.

## Jouer sans connexion Microsoft dans Basalt

Basalt peut ajouter une instance au launcher officiel de Minecraft, où tu es déjà connecté. Clique sur **Jouer**, puis sur **Ouvrir le launcher officiel**, et choisis le profil « (Basalt) ». Le temps de jeu, le journal, le plein écran et le serveur au lancement ne sont pas suivis dans ce cas.

## Activer la connexion Microsoft

À faire une seule fois, par le propriétaire de Basalt. Les joueurs cliquent ensuite sur **Se connecter avec Microsoft**, sans rien configurer.

1. Sur [portal.azure.com](https://portal.azure.com), ouvre **App registrations**, puis **New registration**. Nom : `Basalt`. Comptes : **Personal Microsoft accounts only**.
2. Dans **Authentication**, ajoute la plateforme **Mobile and desktop applications** avec l'adresse `http://localhost`.
3. Copie l'**Application (client) ID** dans `src/core/config.ts`. Ce n'est pas un secret.
4. Demande à Mojang d'approuver cet identifiant : [aka.ms/mce-reviewappid](https://aka.ms/mce-reviewappid). Avant son accord, la connexion échoue.

N'utilise pas l'identifiant d'un autre launcher : il ne représente que son propre logiciel.

Pour essayer un identifiant sans modifier le code, définis la variable `BASALT_CLIENT_ID`.

## Développer

Il faut Node.js 22 ou plus.

| Commande | Effet |
| --- | --- |
| `npm install` | installe les dépendances |
| `npm start` | compile et ouvre l'application |
| `npm test` | teste le moteur |
| `npm run smoke` | ouvre l'application et vérifie que Minecraft démarre |
| `npm run dist:mac` | crée les `.dmg` dans `release/` (sur un Mac) |
| `npm run dist:win` | crée l'installateur dans `release/` (sous Windows) |

- `src/core` : le moteur (téléchargements, Java, Fabric, Forge, NeoForge, Quilt, Modrinth, CurseForge, connexion, lancement), sans Electron
- `src/main` : la fenêtre et les échanges avec l'interface
- `src/ui` : l'interface React

## Publier une version

```bash
npm version patch
```

```bash
git push --follow-tags
```

GitHub fabrique alors les applications Mac et Windows, vérifie qu'elles démarrent Minecraft, puis les publie dans **Releases**. L'onglet **Actions** permet aussi de lancer la fabrication sans publier, ou de publier en cochant la case prévue.

Basalt cherche la dernière version dans **Releases** à l'ouverture, puis toutes les six heures. Il vérifie l'empreinte du fichier avant de l'installer. Le dépôt doit être public pour que les joueurs reçoivent les mises à jour.

Pour signer l'installateur Windows, voir [docs/signpath.md](docs/signpath.md).

## Limites actuelles

Un modpack installé avant la 0.9 ne propose pas de mise à jour : réinstalle-le pour en profiter. Forge fonctionne à partir de Minecraft 1.7.10, et refuse la démo jusqu'à la 1.12.2 : il faut un compte pour ces versions.

## Code signing policy

[Code signing policy](docs/code-signing-policy.md) · [Privacy policy](docs/privacy.md)

## Licence

[MIT](LICENSE)
