import { PanelLeftClose, FilePlus, Upload, FlaskConical, CircleStop, PackageOpen, FolderGit2, AppWindow, Gauge, Earth, ListPlus, CircleHelp, FolderInput, LayoutGrid, Archive, Plug, RotateCw, ScrollText, SearchCheck, Globe, Server as Rack, SlidersHorizontal, Terminal, UsersRound, Bell, ChartColumn, ChevronsDown, MousePointerClick, Search, UserPlus, Expand, Grab, Hexagon, Image, Mountain, Package, Rotate3d, Server, Share2, Shirt, Sparkles, Users, Ellipsis, Puzzle } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import { compareNumbers } from '../shared/ranges'
import { Landscape } from './Columns'
import type { Shared, View } from './common'
import { Logo } from './Logo'
import { LookPicker } from './Looks'

interface Item { icon: ReactNode; title: string; text: string; open?: [View, string] }
/** Ce que chaque version apporte, la plus récente d'abord. Un test refuse une version sans nouveautés. */
const NEWS: { version: string; looks?: boolean; items: Item[] }[] = [
  { version: '0.34.0', items: [
    { icon: <PanelLeftClose />, title: fr`Atelier et Classique ne font plus qu'un`, text: fr`Le tableau d'Atelier, avec la barre à gauche et les modpacks populaires de Classique. En bas de la barre, un bouton choisit : les noms, ou juste les logos.`, open: [{ page: 'settings' }, fr`Choisir mon interface`] },
  ] },
  { version: '0.33.0', items: [
    { icon: <FilePlus />, title: fr`Crée la page de ton mod`, text: fr`Ton mod n'est pas encore sur Modrinth ? Clique sur Publier dans Mods perso : Basalt crée sa page avec son icône, puis y envoie ta version.`, open: [{ page: 'projects' }, fr`Voir mes mods perso`] },
  ] },
  { version: '0.32.0', items: [
    { icon: <Upload />, title: fr`Publie tes mods depuis Basalt`, text: fr`Dans Mods perso, clique sur Publier : Basalt envoie la version choisie sur ta page Modrinth, avec ses nouveautés et ses versions de Minecraft.`, open: [{ page: 'projects' }, fr`Voir mes mods perso`] },
    { icon: <FlaskConical />, title: fr`Dépose tes mods Rust`, text: fr`Glisse un fichier .hmod dans Basalt et choisis ton instance. Il est rangé, allumé, puis compilé par Horizon quand tu joues en Rust.` },
  ] },
  { version: '0.31.0', items: [
    { icon: <FlaskConical />, title: fr`Horizon s'installe tout seul`, text: fr`Pour jouer en Rust, plus besoin de passer par un site : Basalt télécharge la version officielle, vérifie sa signature et l'installe.`, open: [{ page: 'settings', tab: 'advanced' }, fr`Ouvrir les réglages`] },
    { icon: <Puzzle />, title: fr`Tes mods Java en Rust`, text: fr`Basalt te dit ce que chaque mod donne en Rust, et convertit ses blocs, ses objets et ses recettes quand c'est possible.` },
  ] },
  { version: '0.30.0', items: [
    { icon: <FlaskConical />, title: fr`Essaie Minecraft en Rust`, text: fr`Expérimental : Basalt peut ouvrir une copie de tes mondes dans Horizon, un Minecraft refait en Rust. À activer dans les réglages avancés.`, open: [{ page: 'settings', tab: 'advanced' }, fr`Ouvrir les réglages`] },
  ] },
  { version: '0.29.0', items: [
    { icon: <CircleStop />, title: fr`Arrête le jeu pendant qu'il se lance`, text: fr`Tu as cliqué trop vite ? « Arrêter » marche dès le début, même pendant les téléchargements. Ce qui est déjà téléchargé est gardé.` },
  ] },
  { version: '0.28.0', items: [
    { icon: <PackageOpen />, title: fr`Emporte tout ton Basalt`, text: fr`Instances, mondes, mods perso et réglages tiennent dans un seul fichier. Importe-le sur un autre ordinateur, Mac ou Windows, et retrouve tout.`, open: [{ page: 'settings', tab: 'advanced' }, fr`Ouvrir les réglages`] },
  ] },
  { version: '0.27.0', items: [
    { icon: <FolderGit2 />, title: fr`Tes mods, reliés à GitHub`, text: fr`Relie un projet à son dépôt : dès que tu y ajoutes un fichier .jar, la nouvelle version arrive dans Basalt. Elle peut même s'installer toute seule dans tes instances.`, open: [{ page: 'projects' }, fr`Voir mes mods perso`] },
  ] },
  { version: '0.26.1', items: [
    { icon: <AppWindow />, title: fr`Le haut de la fenêtre, remis d'aplomb`, text: fr`Sur Windows, réduire, agrandir et fermer sont alignés avec le menu, et la page ne passe plus dessous quand tu défiles.` },
  ] },
  { version: '0.26.0', items: [
    { icon: <Gauge />, title: fr`Plus de mémoire pour Minecraft`, text: fr`Quand tu joues sans regarder Basalt, il se met en pause et rend jusqu'à 100 Mo au jeu. Un clic le rouvre à la même page.`, open: [{ page: 'settings', tab: 'game' }, fr`Ouvrir les réglages`] },
    { icon: <Image />, title: fr`Des captures plus légères`, text: fr`La galerie montre de petites images et garde la vraie pour le plein écran. Les téléchargements demandent aussi moins de travail à ton ordinateur.`, open: [{ page: 'shots' }, fr`Voir mes captures`] },
  ] },
  { version: '0.25.0', items: [
    { icon: <ListPlus />, title: fr`Tes listes de mods`, text: fr`Garde tes mods préférés dans une liste, puis ajoute-les d'un coup à n'importe quelle instance. Basalt prend la bonne version et te dit lesquels n'existent pas.`, open: [{ page: 'discover', lists: true }, fr`Voir mes listes`] },
    { icon: <Earth />, title: fr`Tous tes mondes au même endroit`, text: fr`Leur taille, leur dernière sauvegarde et un bouton pour y jouer. La page est dans Plus.`, open: [{ page: 'worlds' }, fr`Voir mes mondes`] },
  ] },
  { version: '0.24.0', items: [
    { icon: <Users />, title: fr`Ton jeu s'affiche dans Discord`, text: fr`Tes amis voient l'instance que tu lances et depuis combien de temps, jamais l'adresse d'un serveur. Tu peux le couper dans les réglages.`, open: [{ page: 'settings', tab: 'game' }, fr`Ouvrir les réglages`] },
  ] },
  { version: '0.23.1', items: [
    { icon: <Package />, title: fr`La 0.23 arrive aussi sur Windows`, text: fr`Elle n'était sortie que sur Mac. Les deux ont maintenant les mêmes nouveautés.` },
  ] },
  { version: '0.23.0', items: [
    { icon: <Users />, title: fr`Une instance partagée qui reste à jour`, text: fr`Ajoute un mod, et tes amis reçoivent le changement en un clic. Ouvre l'instance, choisis Inviter un ami, puis Garder à jour.`, open: [{ page: 'library' }, fr`Voir mes instances`] },
    { icon: <Puzzle />, title: fr`Tu sais où vont tes mods`, text: fr`Dans Ajouter des mods, l'instance choisie s'affiche en grand, et tu en changes en un clic.`, open: [{ page: 'discover' }, fr`Ajouter des mods`] },
    { icon: <Image />, title: fr`Tes captures en grand`, text: fr`Passe d'une image à l'autre, recadre-les ou mets-en une en décor.`, open: [{ page: 'shots' }, fr`Voir mes captures`] },
    { icon: <Server />, title: fr`Serveurs en deux onglets`, text: fr`Ceux où tu joues d'un côté, le tien de l'autre.`, open: [{ page: 'servers' }, fr`Ouvrir Serveurs`] },
    { icon: <SlidersHorizontal />, title: fr`Les mêmes touches partout`, text: fr`Dans Réglages, Jeu, choisis Toutes : tes touches, ton volume et ta sensibilité suivent d'une instance à l'autre.`, open: [{ page: 'settings', tab: 'game' }, fr`Ouvrir les réglages`] },
  ] },
  { version: '0.22.0', items: [
    { icon: <Ellipsis />, title: fr`Un menu plus court`, text: fr`Captures, Skins et Statistiques sont rangés dans Plus. Les noms des pages restent affichés, même dans une petite fenêtre.` },
    { icon: <Puzzle />, title: fr`Des noms plus clairs`, text: fr`Découvrir s'appelle maintenant Ajouter des mods, et tes propres créations sont dans Mods perso.`, open: [{ page: 'discover' }, fr`Ajouter des mods`] },
  ] },
  { version: '0.21.1', items: [
    { icon: <FolderInput />, title: fr`Importe en créant une instance`, text: fr`La fenêtre Nouvelle instance a un onglet pour reprendre tes instances d'un autre launcher, avec leurs mods et leurs mondes.` },
  ] },
  { version: '0.21.0', items: [
    { icon: <Sparkles />, title: fr`Un départ guidé`, text: fr`Dis comment tu veux jouer : avec des mods, sans mods, avec un modpack ou depuis un autre launcher. Basalt choisit la version et prépare tout.` },
    { icon: <CircleHelp />, title: fr`Les mots difficiles expliqués`, text: fr`Un « ? » à côté de loader, shader, mémoire ou modpack dit en une phrase à quoi ça sert.` },
    { icon: <SlidersHorizontal />, title: fr`Des réglages rangés`, text: fr`Apparence, jeu, sauvegardes, compte et avancé ont chacun leur onglet. Dans une instance, les réglages rares sont repliés.`, open: [{ page: 'settings' }, fr`Ouvrir les réglages`] },
    { icon: <LayoutGrid />, title: fr`Mes instances`, text: fr`La Bibliothèque change de nom, pour qu'on sache tout de suite ce qu'elle contient.`, open: [{ page: 'library' }, fr`Voir mes instances`] },
  ] },
  { version: '0.20.0', items: [
    { icon: <SearchCheck />, title: fr`Trouver le mod qui fait planter`, text: fr`Basalt désactive tes mods par moitié et relance le jeu jusqu'à trouver le coupable, puis remet tout en place. Le bouton est dans l'onglet Contenu, et sous chaque plantage.` },
    { icon: <Plug />, title: fr`Des plugins sur ton serveur`, text: fr`Choisis Plugins en créant un serveur : protections, économie, commandes comme /home… Tes amis n'ont rien à installer.`, open: [{ page: 'servers' }, fr`Voir mes serveurs`] },
    { icon: <ScrollText />, title: fr`Les règles du monde en un clic`, text: fr`Garder son inventaire en mourant, creepers sans dégâts, nuit passée par un seul dormeur : tout est dans l'onglet Règles.` },
    { icon: <RotateCw />, title: fr`Un serveur qui se gère tout seul`, text: fr`Il se rouvre après un plantage, sauvegarde le monde pendant le jeu et peut se fermer quand il n'y a plus personne.` },
  ] },
  { version: '0.19.0', items: [
    { icon: <Rack />, title: fr`Ton propre serveur`, text: fr`Crée un serveur Minecraft sur ton ordinateur en quelques clics, tout neuf ou à partir d'une instance, avec ses mods et son monde.`, open: [{ page: 'servers' }, fr`Créer mon serveur`] },
    { icon: <Terminal />, title: fr`Une vraie interface pour le gérer`, text: fr`Démarre, arrête, redémarre, suis la console, envoie des commandes, change l'heure ou la météo en un clic.` },
    { icon: <UsersRound />, title: fr`Les joueurs`, text: fr`Vois qui est en ligne, nomme des opérateurs, expulse, bannis, ou réserve le serveur à tes invités.` },
    { icon: <Globe />, title: fr`Ouvert à tes amis`, text: fr`Basalt demande à ta box de laisser entrer les joueurs. Copie l'adresse, ou envoie une invitation avec les mods déjà prêts.` },
    { icon: <SlidersHorizontal />, title: fr`Réglages, mods et mondes`, text: fr`Difficulté, places, mode de jeu, mods, sauvegardes : tout se change sans ouvrir un seul fichier.` },
  ] },
  { version: '0.18.0', items: [
    { icon: <UserPlus />, title: fr`Invite un ami`, text: fr`Crée un fichier avec ton instance, ses mods et ton serveur. Ton ami l'ouvre dans son Basalt, tout s'installe et il te rejoint.`, open: [{ page: 'servers' }, fr`Ouvrir Serveurs`] },
    { icon: <Search />, title: fr`Recherche rapide`, text: fr`Cmd+K sur Mac, Ctrl+K sur Windows : lance une instance, rejoins un serveur, ouvre une page ou trouve un mod sans quitter le clavier.` },
    { icon: <MousePointerClick />, title: fr`Clic droit partout`, text: fr`Jouer, inviter, dupliquer ou supprimer : fais un clic droit sur une instance, dans toutes les interfaces.` },
    { icon: <ChartColumn />, title: fr`Tes statistiques`, text: fr`Ton temps de jeu semaine par semaine, ta plus longue partie et tes instances préférées, même pour les parties d'avant.`, open: [{ page: 'stats' }, fr`Voir mes statistiques`] },
    { icon: <Archive />, title: fr`Sauvegardes régulières`, text: fr`Basalt peut sauvegarder tes mondes chaque jour ou chaque semaine, et en garder une copie dans iCloud ou Google Drive.`, open: [{ page: 'settings', tab: 'backups' }, fr`Ouvrir les réglages`] },
    { icon: <Bell />, title: fr`Alertes des serveurs`, text: fr`Sois prévenu quand un serveur rouvre ou quand il y a du monde. Clique sur le crayon d'un serveur pour choisir.`, open: [{ page: 'servers' }, fr`Ouvrir Serveurs`] },
  ] },
  { version: '0.17.0', items: [
    { icon: <Server />, title: fr`Tes serveurs`, text: fr`Vois qui est en ligne sur tes serveurs préférés et rejoins-les dans la bonne instance. Basalt peut reprendre ceux que tu as déjà dans Minecraft.`, open: [{ page: 'servers' }, fr`Ouvrir Serveurs`] },
    { icon: <Rotate3d />, title: fr`Les skins en 3D`, text: fr`Fais tourner chaque personnage à la souris. Passe dessus et il se met à marcher.`, open: [{ page: 'skins' }, fr`Ouvrir Skins`] },
    { icon: <Grab />, title: fr`Range tes instances`, text: fr`Fais glisser un hexagone, une carte ou une ligne pour choisir sa place. Au clavier : Alt et une flèche.` },
    { icon: <Sparkles />, title: fr`Un launcher qui bouge`, text: fr`Les pages, les cartes et les décors sont animés. Tu peux tout arrêter dans les réglages.`, open: [{ page: 'settings' }, fr`Ouvrir les réglages`] },
  ] },
  { version: '0.16.0', items: [
    { icon: <Hexagon />, title: fr`Tes hexagones à ton goût`, text: fr`Dans l'interface Orgues, fais un clic droit sur un hexagone : change son décor, mets ta propre image, ajoute un contour de couleur ou cache son nom.` },
    { icon: <Share2 />, title: fr`Partage tes projets`, text: fr`Ouvre un de tes mods et clique sur Partager : Basalt crée un fichier à envoyer. L'autre joueur le dépose dans son Basalt, et tes prochaines versions rejoindront le même projet.`, open: [{ page: 'projects' }, fr`Ouvrir Mods perso`] },
    { icon: <Expand />, title: fr`Corrigé`, text: fr`Dans Orgues, une notification ne fait plus bouger les hexagones. Les téléchargements et leurs erreurs s'affichent en entier dans toutes les interfaces.` },
  ] },
  { version: '0.15.0', items: [
    { icon: <Users />, title: fr`Les skins de la communauté`, text: fr`Parcours des milliers de skins, cherche un style, ou tape le pseudo d'un joueur pour voir le sien. Garde ceux qui te plaisent ou porte-les tout de suite.`, open: [{ page: 'skins' }, fr`Ouvrir Skins`] },
  ] },
  { version: '0.14.0', items: [
    { icon: <Logo size={24} />, title: fr`Un nouveau logo`, text: fr`Le soleil se lève derrière les colonnes de basalte. Tu le retrouves dans l'icône de l'application et en haut de la fenêtre.` },
    { icon: <ChevronsDown />, title: fr`Gérer sans quitter Panorama`, text: fr`Dans l'interface Panorama, fais défiler vers le bas : les mods, les mondes, les captures et les réglages de l'instance sont sous le décor.` },
  ] },
  { version: '0.12.0', looks: true, items: [
    { icon: <Mountain />, title: fr`De grands décors`, text: fr`Chaque instance a son paysage de basalte : aube, plein jour, nuit étoilée, neige, lave ou crépuscule.` },
    { icon: <Sparkles />, title: fr`Un écran pour les nouveautés`, text: fr`Il s'ouvre une fois après chaque mise à jour. Tu le retrouves en bas des réglages.` },
  ] },
  { version: '0.11.0', items: [
    { icon: <Package />, title: fr`Mods perso`, text: fr`Range tes propres mods par projet, garde leurs versions et installe-les dans tes instances.`, open: [{ page: 'projects' }, fr`Ouvrir Mods perso`] },
    { icon: <Image />, title: fr`Captures`, text: fr`Les captures d'écran de toutes tes instances, réunies sur une page.`, open: [{ page: 'shots' }, fr`Voir mes captures`] },
    { icon: <Shirt />, title: fr`Skins`, text: fr`Garde tes skins au même endroit, regarde-les de face et de dos, et porte celui que tu veux.`, open: [{ page: 'skins' }, fr`Ouvrir Skins`] },
    { icon: <Expand />, title: fr`Corrigé`, text: fr`Sur Mac, le titre ne se décale plus en plein écran. La fenêtre de création d'une instance reste en place quand tu changes de loader.` },
  ] },
]

/** Nouveautés pas encore lues : celles d'après la version que le joueur utilisait avant. */
export const unread = (now: string, seen?: string) => NEWS.some(n => isNew(n.version, now, seen))
const isNew = (v: string, now: string, seen?: string) => compareNumbers(v, now) <= 0 && (!seen || compareNumbers(v, seen) > 0)

/** Présente la version installée, et celles sautées depuis la dernière lecture. */
export function NewsScreen({ state, go, run, seen, close }: Shared & { seen?: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal() }, [])
  const list = NEWS.filter(n => isNew(n.version, state.version, seen))
  return <dialog ref={ref} className="whatsnew" onClose={close} aria-label={fr`Nouveautés`}>
    <header><Landscape wide seed="nouveautés" /><div><h1>{fr`Quoi de neuf ?`}</h1><p>{fr`Basalt ${state.version} est installé.`}</p></div></header>
    <div className="whatsnew-body">{list.map((n, k) => <section key={n.version}>
      {k > 0 && <h2>{fr`Arrivé avec la ${n.version}`}</h2>}
      {n.looks && <div className="choose"><h2>{fr`Choisis ton interface`}</h2><p>{fr`Basalt en a maintenant quatre. Clique pour essayer, tu pourras en changer dans les réglages.`}</p>
        <LookPicker value={state.settings.look} save={s => run(() => window.basalt.saveSettings(s))} /></div>}
      <ul>{n.items.map(i => <li key={i.title}>{i.icon}<div><strong>{i.title}</strong><p>{i.text}</p>
        {i.open && <button className="link" onClick={() => { go(i.open![0]); ref.current!.close() }}>{i.open[1]}</button>}</div></li>)}</ul></section>)}</div>
    <footer><button className="primary" autoFocus onClick={() => ref.current!.close()}>{fr`C'est parti`}</button></footer>
  </dialog>
}
