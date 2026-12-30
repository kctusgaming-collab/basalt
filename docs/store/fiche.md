# Fiche du Store

Rien ici ne doit laisser croire que Basalt est un produit officiel : n'ajoute ni logo ni image du jeu.

## Français

**Description courte**

Un launcher indépendant, gratuit et open source : une instance par façon de jouer, avec sa version, ses mods et ses mondes. Nécessite Minecraft: Java Edition.

**Description**

Basalt nécessite Minecraft: Java Edition, vendu séparément, et le launcher officiel de Minecraft pour jouer avec ton compte. Basalt n'est pas un produit officiel Minecraft. Il n'est ni approuvé par Mojang ou Microsoft, ni associé à eux.

Basalt range tes façons de jouer dans des instances. Chacune garde sa version du jeu, ses mods, ses mondes et ses réglages, sans déranger les autres.

Trouve des mods, des packs de ressources et des shaders, et ajoute-les en un clic. Quand le jeu plante, Basalt explique pourquoi, et peut chercher le mod fautif à ta place.

Ouvre aussi ton propre serveur sur ton ordinateur : console, joueurs, mondes, règles et sauvegardes se gèrent avec des boutons.

Tes instances sont dans le dossier Basalt de ton dossier personnel. Désinstaller l'application ne l'efface pas, pour garder tes mondes. Supprime ce dossier pour tout enlever.

**Fonctions**

- Une version, des mods et des mondes séparés pour chaque instance
- Fabric, Quilt, Forge et NeoForge installés pour toi
- Sauvegarde des mondes
- Explication des plantages et recherche du mod fautif
- Serveur sur ton ordinateur, géré sans ligne de commande
- Quatre interfaces, en clair ou en sombre
- Sans publicité, code source ouvert

**Termes de recherche** : launcher ; mods ; modpack ; instances ; serveur de jeu ; shaders ; gestionnaire de mods

**Légendes des captures**

1. Choisis une instance et joue.
2. Ton serveur, avec les actions utiles à portée de main.
3. Les règles du monde changent tout de suite, sans commande.
4. Les mods d'une instance, à activer ou à couper.
5. Une autre des quatre interfaces.

## English

**Short description**

An independent, free and open source launcher: one instance for each way you play, with its own version, mods and worlds. Requires Minecraft: Java Edition.

**Description**

Basalt requires Minecraft: Java Edition, sold separately, and the official Minecraft launcher to play with your account. Basalt is not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft.

Basalt sorts the ways you play into instances. Each one keeps its own game version, mods, worlds and settings, without disturbing the others.

Find mods, resource packs and shaders, and add them in one click. When the game crashes, Basalt explains why, and can look for the faulty mod for you.

You can also open your own server on your computer: console, players, worlds, rules and backups are all managed with buttons.

Your instances are in the Basalt folder of your personal folder. Uninstalling the app does not delete it, so you keep your worlds. Delete that folder to remove everything.

**Features**

- Separate version, mods and worlds for every instance
- Fabric, Quilt, Forge and NeoForge installed for you
- World backups
- Crash explanations and faulty mod search
- A server on your computer, managed without commands
- Four interfaces, light or dark
- No ads, open source

**Search terms**: launcher; mods; modpack; instances; game server; shaders; mod manager

**Screenshot captions**

1. Pick an instance and play.
2. Your server, with useful actions at hand.
3. World rules change right away, without commands.
4. The mods of an instance, to turn on or off.
5. Another of the four interfaces.

## Réponses pour Microsoft (en anglais)

**Why does the app need `runFullTrust`?**

Basalt is a desktop app built with Electron. It starts Java processes (the game and, if the user asks for one, a local game server), and writes the user's instances to a folder they can open. It also adds an entry to the official Minecraft launcher when the user asks for it. It never asks for administrator rights.

**Notes for certification**

No account is needed to test the app. Choose "New instance", pick a version and create it. Press Play, then "Start the demo": the game files are downloaded from Mojang's servers and the demo starts. The full game needs an owned copy of Minecraft: Java Edition and the official launcher. Mods are optional, are only installed when the user asks for them, and come from Modrinth, or from CurseForge if the user sets it up. Each mod runs inside the game. The app itself is only updated through the Store. User data is kept in %USERPROFILE%\Basalt after uninstall, as the description says. Source code: https://github.com/kctusgaming-collab/basalt
