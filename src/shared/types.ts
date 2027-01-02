/** « paper » n'existe que pour les serveurs : il ajoute des plugins au jeu normal. */
export type Loader = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt' | 'paper'
export interface LoaderVersion { version: string; recommended: boolean }
export type ContentKind = 'mod' | 'resourcepack' | 'shader'
export type ProjectKind = ContentKind | 'modpack'

export interface ContentItem {
  /** Nom du fichier sans le suffixe « .disabled ». */
  file: string
  kind: ContentKind
  enabled: boolean
  title: string
  icon?: string
  projectId?: string
  versionId?: string
  versionName?: string
  /** Numéro du projet sur CurseForge, s'il vient de là. */
  curse?: number
}
/** Mise à jour de contenu que l'on peut annuler. Les anciens fichiers restent dans le dossier « history ». */
export interface Change { id: string; at: number; items: { old: ContentItem; file: string }[]
  /** Présent si c'est un modpack entier qui a changé de version. */
  pack?: { title: string; version?: boolean; before: Partial<Instance>; added: string[]; removed: string[] }
}
/** Modpack d'où vient une instance. */
export interface PackMeta { projectId: string; versionId: string; versionName: string; title: string }
/** Fichier d'un mod du joueur. `minecraft` : versions demandées, telles qu'écrites par le mod. `needs` : bibliothèques connues qu'il lui faut. */
export interface OwnVersion { id: string; number: string; file: string; loaders: Loader[]; minecraft: string[]; needs: string[]; size: number; added: number; /** Adresse de cette version sur Modrinth, si Basalt l'y a publiée. */ published?: string }
/** Mod du joueur, avec ses versions de la plus récente à la plus ancienne. L'identifiant commence par « own: ». */
export interface OwnProject { id: string; modId?: string; name: string; description: string; icon?: string; created: number; versions: OwnVersion[]; github?: GithubLink; modrinth?: ModrinthPage; /** Où le mod tourne, choisi en créant sa page. */ side?: ModSide }
/** Page d'un mod sur Modrinth. `status` : « approved » quand tout le monde la voit. */
export interface ModrinthPage { id: string; slug: string; title: string; icon?: string; status: string }
/** De quoi remplir la fenêtre de publication. `releases` : versions de Minecraft connues de Modrinth, la plus récente d'abord. */
export interface PublishInfo { name: string; pages: ModrinthPage[]; releases: string[] }
export type ModSide = 'client' | 'server' | 'both'
/** Ce que la fiche du mod propose pour sa page. */
export interface PageHints { side: ModSide; license: string }
/** Nouvelle page Modrinth. `slug` : fin de son adresse. `summary` : une phrase ; `body` : la présentation complète. */
export interface PageOrder { title: string; slug: string; summary: string; body: string; categories: string[]; license: string; side: ModSide }
export interface PublishOrder { versionId: string; page: string; changelog: string; channel: 'release' | 'beta' | 'alpha'; minecraft: string[] }
/** Dépôt d'où viennent les versions. `seen` : fichiers déjà examinés. `auto` : les instances se mettent à jour toutes seules. */
export interface GithubLink { repo: string; seen: string[]; auto?: boolean; checked?: number; problem?: string }
/** Skin de la collection. `old` : ancien format 64 × 32, toujours à bras larges. */
export interface Skin { id: string; name: string; slim: boolean; old?: boolean; added: number; /** Image d'origine, pour un skin de la communauté. */ texture?: string }
/** Skin trouvé en ligne. `look` est le même pour deux images identiques. */
export interface CommunitySkin { texture: string; look: string; name?: string; slim: boolean; old?: boolean; player?: boolean }
export interface CommunityPage { skins: CommunitySkin[]; after?: string }
/** Chose à emporter sur un autre ordinateur. `backups` : taille de ses sauvegardes, comptée à part. `here` : déjà dans ce Basalt. */
export interface TransferItem { id: string; kind: 'instance' | 'host' | 'projects' | 'skins' | 'prefs'; name: string; size: number; backups: number; here?: boolean }
/** Ce qu'un mod Java donne une fois converti pour Horizon. `have` : déjà converti. */
export interface RustMod { title: string; icon?: string; projectId?: string; verdict: 'works' | 'partly' | 'no' | 'unknown'; blocks: number; items: number; have: boolean }
/** Mod fait pour Horizon. `native` : écrit en Rust, il doit être compilé et n'est pas isolé du reste de l'ordinateur. */
export interface RustFile { id: string; name: string; version: string; description: string; native: boolean }
/** Horizon, le Minecraft refait en Rust. `worlds` : ceux de l'instance ; `copied` : a déjà sa copie chez Horizon. */
export interface RustInfo { found: boolean; account: string | null; worlds: { folder: string; name: string; copied: boolean }[]; mods: RustFile[] }
export interface TransferCard { format: 1; version: string; platform: string; created: number; items: TransferItem[] }
/** Place prise sur le disque, en octets. */
export interface Storage { instances: { id: string; name: string; size: number }[]; shared: number; unused: number }
/** Fichier que son auteur ne laisse télécharger que sur le site de CurseForge. */
export interface Missing { kind: ContentKind; file: string; title: string; url: string }

/** Apparence choisie par le joueur. Rien = paysage d'origine de l'instance. */
export interface Art { scene?: number; /** Autre paysage tiré au sort. */ variant?: number; /** Image du joueur, à la place du paysage. */ image?: string; border?: string; /** Nom caché sur l'hexagone. */ nameless?: boolean }
export interface ArtPatch { scene?: number | null; variant?: number | null; border?: string | null; nameless?: boolean }

export interface Instance {
  id: string
  name: string
  mcVersion: string
  loader: Loader
  loaderVersion?: string
  memoryMb: number
  jvmArgs: string
  created: number
  lastPlayed?: number
  playSeconds: number
  content: ContentItem[]
  /** Adresse de l'icône : Modrinth, ou image choisie par le joueur. */
  icon?: string
  art?: Art
  /** Taille de la fenêtre du jeu ; absente = celle de Minecraft. */
  width?: number
  height?: number
  fullscreen?: boolean
  /** Serveur rejoint dès l'ouverture du jeu, « adresse » ou « adresse:port ». */
  server?: string
  /** Sauvegarde les mondes modifiés avant chaque partie. */
  autoBackup?: boolean
  history?: Change[]
  pack?: PackMeta
  favorite?: boolean
  group?: string
  missing?: Missing[]
  /** Parties faites dans le launcher officiel : secondes déjà comptées pour chaque journal. */
  official?: { since: number; seen: Record<string, number> }
  /** Garde ses propres touches et réglages de Minecraft. */
  ownOptions?: boolean
  /** Partagée en continu : le fichier suit chaque changement. */
  share?: Share
  /** Suit l'instance partagée d'un ami. */
  follow?: Follow
  /** Présent si c'est un serveur que le joueur héberge. */
  host?: HostInfo
}

/** Mod, textures ou shader d'une instance partagée. */
export interface LiveItem { file: string; title: string; project?: string; version?: string }
/** Partie « partage continu » d'une invitation. `rev` augmente à chaque envoi ; `link` mène toujours à la dernière version. */
export interface LiveCard { id: string; rev: number; link?: string; items: LiveItem[] }
/** `file` : fichier tenu à jour, souvent dans Drive ou Dropbox. `mark` : contenu au dernier envoi. */
export interface Share { id: string; file: string; link?: string; server?: { name: string; address: string }; mark?: string; at?: number; problem?: string }
export interface FollowNext { rev: number; mcVersion: string; loader: Loader; added: string[]; removed: string[]; changed: string[] }
export interface Follow { id: string; rev: number; link?: string; file?: string; items: LiveItem[]; etag?: string; next?: FollowNext }

/** `world` : dossier du monde ouvert. `internet` : ouvrir la box aux joueurs. `instanceId` : instance pour y jouer soi-même. */
export interface HostInfo { port: number; world: string; internet: boolean; instanceId?: string; /** Adresse saisie par le joueur pour ses amis. */ address?: string
  /** Relance le serveur après un plantage. */
  restart?: boolean
  /** Minutes entre deux sauvegardes pendant le jeu, et avant l'arrêt quand il n'y a personne. 0 : jamais. */
  backupEvery?: number
  stopEmpty?: number
  /** Dernières règles connues du monde, et celles à appliquer à la prochaine ouverture. */
  rules?: Record<string, string>
  pending?: Record<string, string>
}
/** Recherche du mod qui cause un problème. `on` : mods activés pour cet essai. `left` : essais restants, environ. */
export interface ModSearch {
  auto: boolean; status: 'running' | 'asking' | 'done'; tries: number; left: number; suspects: number; total: number; on: number
  result?: { kind: 'mods' | 'fine' | 'without' | 'needs'; mods: { file: string; title: string }[] }
}
export interface HostLive {
  status: 'stopped' | 'preparing' | 'starting' | 'running' | 'stopping'
  since?: number
  players: string[]
  /** Adresses pour rejoindre le serveur : dans la maison, et depuis Internet. */
  home?: string
  internet?: string
  /** Pourquoi la box ne s'est pas ouverte. */
  problem?: string
  /** Dernier redémarrage automatique, et le plantage qui l'a causé. */
  restarted?: { at: number; why: string }
}
export interface Host extends Instance { host: HostInfo; live: HostLive }
export interface HostPlayers { ops: string[]; whitelist: string[]; banned: { name: string; reason?: string }[]; known: string[]; /** Seuls les invités entrent. */ closed: boolean }
export type PlayerAction = 'op' | 'deop' | 'allow' | 'disallow' | 'ban' | 'pardon' | 'kick'

export interface World { folder: string; name: string; modified: number; icon?: string }
/** `saved` : dernière sauvegarde. `copies` : combien il y en a. */
export interface OwnedWorld extends World { owner: string; size: number; saved?: number; copies: number }
/** Élément d'une liste de mods. `projectId` commence par « cf: » pour CurseForge. */
export interface ListItem { projectId: string; kind: ContentKind; title: string; icon?: string }
export interface ModList { id: string; name: string; items: ListItem[] }
/** Ce qu'une liste donnerait dans une instance. `failed` : le site n'a pas répondu. */
export interface ListCheck { ready: ListItem[]; have: ListItem[]; missing: ListItem[]; failed: ListItem[] }
export interface Backup { file: string; world: string; created: number; size: number; auto: boolean }
/** `thumb` : la même image en petit, pour les galeries. */
export interface Screenshot { file: string; taken: number; url: string; thumb: string }
export interface ContentUpdate { kind: ContentKind; file: string; title: string; from: string; to: string; versionId: string }
export interface Diagnosis {
  title: string
  details: string[]
  /** Mods installés qui semblent en cause, à désactiver en un clic. */
  mods?: { file: string; title: string }[]
  /** La cause n'est pas certaine. */
  vague?: boolean
}

export interface GameVersion { id: string; type: string; releaseTime: string }

export interface SearchHit {
  project_id: string
  slug: string
  title: string
  description: string
  author: string
  icon_url?: string
  downloads: number
  follows: number
  categories: string[]
}
export interface Project {
  id: string
  slug: string
  title: string
  description: string
  body: string
  icon_url?: string
  downloads: number
  followers: number
  updated: string
  categories: string[]
  license?: { id: string; name: string }
  gallery: { url: string; title?: string; featured: boolean }[]
  source_url?: string
  issues_url?: string
  wiki_url?: string
  discord_url?: string
  /** Page du projet, quand il ne vient pas de Modrinth. */
  page?: string
}
export interface ProjectVersion { id: string; name: string; number: string; type: 'release' | 'beta' | 'alpha'; date: string; gameVersions: string[]; loaders: string[] }
export interface SearchResult { hits: SearchHit[]; total: number }
export type Source = 'modrinth' | 'curseforge'
export interface SearchQuery {
  source?: Source
  kind: ProjectKind
  query: string
  mcVersion?: string
  loader?: Loader
  category?: string
  sort: 'relevance' | 'downloads' | 'newest' | 'updated'
  /** Cherche des mods pour un serveur. */
  server?: boolean
  offset: number
}

export interface Task {
  id: string
  title: string
  step: string
  done: number
  total: number
  status: 'running' | 'done' | 'error'
  error?: string
  instanceId?: string
  /** Le joueur peut l'arrêter : lancement du jeu en cours. */
  stop?: boolean
}

export interface Settings {
  defaultMemoryMb: number
  theme: 'system' | 'dark' | 'light'
  look: 'panorama' | 'atelier' | 'orgues'
  /** Atelier : la barre de gauche ne montre que des logos. */
  icons: boolean
  accent: 'soufre' | 'lichen' | 'lagon' | 'braise' | 'lilas'
  hideOnLaunch: boolean
  /** Libère la mémoire de la fenêtre quand un jeu tourne et qu'elle ne sert pas. */
  rest: boolean
  /** Ouvre le journal de l'instance quand on la lance. */
  openLogs: boolean
  /** Reprend touches, son et langue de Minecraft : jamais, dans les nouvelles instances, ou dans toutes avant chaque partie. */
  copyOptions: 'off' | 'new' | 'all'
  /** Montre le lancement expérimental en Rust. */
  rust: boolean
  /** Montre l'instance jouée dans Discord. */
  discord: boolean
  language: 'system' | 'fr' | 'en'
  /** Sauvegarde les mondes avant de mettre des mods à jour. */
  backupOnUpdate: boolean
  zoom: number
  animations: boolean
  /** Sauvegarde des mondes à intervalle régulier, quand Basalt est ouvert. */
  backups: 'off' | 'day' | 'week'
  /** Dossier qui reçoit une copie des sauvegardes. */
  backupDir?: string
  lastBackup?: number
  /** Ordre des instances choisi à la main. Absent : favorites puis dernière partie. */
  order?: string[]
  /** Le premier lancement a déjà été guidé. */
  guided: boolean
  /** Dernière version dont l'écran des nouveautés a été fermé. */
  seen?: string
}
/** Serveur de la page Serveurs, avec l'instance choisie pour y jouer. */
export interface Server { id: string; name: string; address: string; instanceId?: string; /** Prévenir quand il rouvre. */ alertOpen?: boolean; /** Prévenir à partir de ce nombre de joueurs. */ alertPlayers?: number }
/** Partie jouée. `start` en millisecondes. */
export interface PlaySession { id: string; name: string; start: number; seconds: number }
/** Ce qu'annonce un fichier d'invitation. */
export interface Invite { name: string; mcVersion: string; loader: Loader; server?: { name: string; address: string }; art?: Art; icon?: string; live?: LiveCard }
/** Ce que Basalt a fait d'un fichier déposé ou ouvert : un projet de mod, ou l'instance d'une invitation. */
export interface Received { id: string; added: number; invite?: { name: string; server?: string; /** Nouvelle version d'une instance déjà suivie. */ again?: boolean } }
export interface ServerStatus { online: boolean; ping?: number; players?: number; max?: number; version?: string; motd?: string; icon?: string }
export interface AccountInfo { name: string; uuid: string }
export interface AppState {
  projects: OwnProject[]
  lists: ModList[]
  /** Projet partagé que le joueur vient d'ouvrir depuis son ordinateur. */
  incoming?: string
  instances: Instance[]
  hosts: Host[]
  running: string[]
  /** Le joueur a demandé l'arrêt, et il n'est pas encore fini. */
  stopping: string[]
  settings: Settings
  account: AccountInfo | null
  /** Faux tant que Basalt n'a pas son identifiant Azure. */
  canLogin: boolean
  /** Vrai si Basalt peut afficher un statut dans Discord. */
  canDiscord: boolean
  /** D'où vient la clé CurseForge ; null s'il n'y en a pas. */
  curseforge: 'player' | 'basalt' | null
  /** Vrai si le joueur a donné une clé GitHub. */
  github: boolean
  /** Vrai si le joueur a donné sa clé Modrinth. */
  modrinth: boolean
  tasks: Task[]
  /** Nouvelle version de Basalt, si elle existe. */
  update: { version: string; page: string } | null
  /** Dernier plantage de chaque instance, avec son explication. */
  crashes: Record<string, Diagnosis>
  searches: Record<string, ModSearch>
  totalMemoryMb: number
  dataDir: string
  /** Installé depuis le Microsoft Store, qui s'occupe des mises à jour. */
  store: boolean
  /** Instances et serveurs à reprendre de la version téléchargée sur GitHub. */
  former: number
  version: string
  platform: string
  /** Fenêtre en plein écran : sur Mac, ses boutons disparaissent. */
  fullscreen: boolean
}

/** Instance d'un autre launcher, telle que montrée dans la liste d'import. */
export interface ForeignInstance { key: string; launcher: string; name: string; mcVersion: string; loader: Loader; lastPlayed?: number; problem?: string }

export interface Api {
  state(): Promise<AppState>
  gameVersions(): Promise<GameVersion[]>
  /** Version conseillée à un nouveau joueur, avec ou sans mods. */
  easyVersion(modded: boolean): Promise<string>
  createInstance(o: { name: string; mcVersion: string; loader: Loader; loaderVersion?: string }): Promise<Instance>
  loaderVersions(loader: Loader, mcVersion: string): Promise<LoaderVersion[]>
  updateInstance(id: string, patch: Partial<Pick<Instance, 'name' | 'memoryMb' | 'jvmArgs' | 'width' | 'height' | 'fullscreen' | 'server' | 'autoBackup' | 'loaderVersion' | 'favorite' | 'group' | 'ownOptions'>>): Promise<Instance>
  deleteInstance(id: string): Promise<boolean>
  openFolder(id: string): Promise<void>
  openDataFolder(): Promise<void>
  /** Cherche une nouvelle version de Basalt. Vrai s'il y en a une. */
  checkApp(): Promise<boolean>
  /** Installe la nouvelle version, puis redémarre Basalt. */
  updateApp(): Promise<void>
  duplicateInstance(id: string): Promise<Instance>
  chooseIcon(id: string): Promise<void>
  clearIcon(id: string): Promise<void>
  /** Change l'apparence ; `null` remet tout comme au début. */
  styleInstance(id: string, patch: ArtPatch | null): Promise<void>
  /** Demande une image et en fait le décor de l'instance. */
  chooseArt(id: string): Promise<void>
  exportPack(id: string): Promise<string | null>
  /** Fichiers déposés dans la fenêtre. Renvoie une instance si c'était un modpack. */
  importFiles(paths: string[], instanceId?: string): Promise<Instance | null>
  /** Mondes de toutes les instances et de tous les serveurs du joueur. */
  allWorlds(): Promise<OwnedWorld[]>
  saveList(o: { id?: string; name?: string; items?: ListItem[] }): Promise<ModList>
  deleteList(id: string): Promise<void>
  checkList(id: string, instanceId: string): Promise<ListCheck>
  /** Ajoute ces éléments à l'instance. Un échec n'arrête pas les autres. */
  installList(instanceId: string, items: ListItem[]): Promise<{ added: string[]; manual: string[]; failed: { title: string; why: string }[] }>
  worlds(id: string): Promise<{ worlds: World[]; backups: Backup[] }>
  backupWorld(id: string, folder: string): Promise<void>
  restoreBackup(id: string, file: string): Promise<void>
  deleteWorld(id: string, folder: string): Promise<void>
  screenshots(id: string): Promise<Screenshot[]>
  screenshot(id: string, file: string, action: 'open' | 'copy' | 'trash'): Promise<void>
  /** Enregistre une partie de la capture à côté de l'original. Valeurs de 0 à 1. Renvoie le nom du nouveau fichier. */
  cropScreenshot(id: string, file: string, box: { x: number; y: number; w: number; h: number }): Promise<string>
  /** Met la capture en décor de l'instance `into`. */
  screenshotArt(id: string, file: string, into: string): Promise<void>
  checkUpdates(id: string): Promise<ContentUpdate[]>
  applyUpdates(id: string, updates: ContentUpdate[]): Promise<void>
  /** Annule la dernière mise à jour de contenu. Renvoie les titres remis en place. */
  undoUpdate(id: string): Promise<string[]>
  /** Version plus récente du modpack de l'instance, s'il y en a une. */
  packUpdate(id: string): Promise<ProjectVersion | null>
  updatePack(id: string, versionId: string): Promise<void>
  /** Change la version de Minecraft ou le loader. Renvoie les mods qui n'existent pas pour la nouvelle version : ils sont désactivés. */
  changeVersion(id: string, mcVersion: string, loader: Loader): Promise<string[]>
  /** L'instance ne suit plus son modpack : ses mods se mettent à jour un par un. */
  detachPack(id: string): Promise<void>
  servers(): Promise<Server[]>
  /** Crée un serveur sur cet ordinateur. `eula` : le joueur accepte le contrat de Minecraft. `from` : instance dont on reprend les mods, et `world` l'un de ses mondes. */
  createHost(o: { name: string; mcVersion: string; loader: Loader; loaderVersion?: string; from?: string; world?: string; seed?: string; memoryMb: number; props: Record<string, string>; eula: boolean }): Promise<Host>
  startHost(id: string): Promise<void>
  stopHost(id: string, force?: boolean): Promise<void>
  restartHost(id: string): Promise<void>
  deleteHost(id: string): Promise<boolean>
  hostCommand(id: string, text: string): Promise<void>
  hostProps(id: string): Promise<Record<string, string>>
  saveHostProps(id: string, patch: Record<string, string>): Promise<void>
  updateHost(id: string, p: Partial<HostInfo>): Promise<void>
  /** Règles du monde, ou null si on ne les connaît pas encore. */
  hostRules(id: string): Promise<Record<string, string> | null>
  setHostRule(id: string, rule: string, value: string): Promise<void>
  /** Cherche le mod qui fait planter. `auto` : Basalt lance le jeu lui-même ; sinon le joueur essaie et répond. */
  startSearch(id: string, auto: boolean): Promise<void>
  answerSearch(id: string, bad: boolean): Promise<void>
  stopSearch(id: string): Promise<void>
  hostPlayers(id: string): Promise<HostPlayers>
  hostPlayer(id: string, action: PlayerAction, name: string, reason?: string): Promise<void>
  /** Mémoire utilisée par le serveur, en Mo. */
  hostMemory(id: string): Promise<number | null>
  saveServer(o: Partial<Server>): Promise<Server>
  /** Crée un fichier qui installe l'instance chez un ami, avec le serveur choisi. Faux si le joueur annule. */
  invite(id: string, serverId?: string): Promise<boolean>
  /** Partage continu. `start` demande un dossier et y crée le fichier ; faux si le joueur annule. */
  share(id: string, action: 'start' | 'send' | 'show' | 'stop', serverId?: string): Promise<boolean>
  /** Lien public du fichier partagé, vérifié avant d'être gardé. */
  shareLink(id: string, link: string): Promise<void>
  /** Instance d'un ami. `check` : vrai s'il y a une nouvelle version. */
  follow(id: string, action: 'check' | 'apply' | 'stop'): Promise<boolean>
  sessions(): Promise<PlaySession[]>
  /** Sauvegarde maintenant tous les mondes joués depuis leur dernière sauvegarde. Renvoie leur nombre. */
  backupAll(): Promise<number>
  chooseBackupDir(): Promise<void>
  removeServer(id: string): Promise<void>
  pingServer(address: string): Promise<ServerStatus>
  /** Reprend les serveurs enregistrés dans Minecraft. Renvoie le nombre de nouveaux. */
  takeServers(): Promise<number>
  storage(): Promise<Storage>
  createProject(o: { name: string; description: string }): Promise<string>
  /** Ajoute des .jar. Sans chemins, ouvre le choix de fichiers ; sans projet, chaque mod rejoint le sien. Null si le joueur annule. */
  addToProject(id?: string, paths?: string[]): Promise<Received | null>
  updateProject(id: string, o: { name?: string; description?: string; auto?: boolean }): Promise<void>
  /** Relie un projet à un dépôt GitHub. Sans projet, il est créé d'après le mod trouvé. */
  linkProject(id: string | undefined, repo: string): Promise<Received>
  unlinkProject(id: string): Promise<void>
  /** Cherche de nouvelles versions tout de suite. Renvoie leur nombre. */
  checkProject(id: string): Promise<number>
  /** Clé GitHub en lecture, pour les dépôts privés. Vide : oubliée. */
  setGithubKey(key: string): Promise<void>
  /** Clé Modrinth, pour publier ses mods. Vide : oubliée. */
  setModrinthKey(key: string): Promise<void>
  /** Pages Modrinth du joueur et versions de Minecraft possibles. */
  publishInfo(): Promise<PublishInfo>
  /** Ce que Basalt peut proposer pour la page de ce mod. */
  pageHints(id: string): Promise<PageHints>
  /** Crée la page du mod sur Modrinth, en brouillon, avec l'icône du projet. */
  createPage(id: string, o: PageOrder): Promise<ModrinthPage>
  /** Publie une version d'un mod perso sur Modrinth. Renvoie son adresse. */
  publishVersion(id: string, o: PublishOrder): Promise<string>
  /** Ce que le joueur peut emporter sur un autre ordinateur. */
  transferable(): Promise<TransferItem[]>
  /** Écrit un seul fichier avec tout ce qui est choisi. Faux si le joueur annule. */
  exportAll(ids: string[], backups: boolean): Promise<boolean>
  /** Demande un fichier d'export et montre son contenu. Null si le joueur annule. */
  openTransfer(): Promise<TransferCard | null>
  /** Ajoute ce qui est choisi dans le fichier ouvert. Renvoie le nombre d'instances et de serveurs. */
  importAll(ids: string[], backups: boolean): Promise<number>
  /** Enregistre un fichier .basalt à envoyer à un autre joueur. Faux si annulé. */
  shareProject(id: string, versions: string[]): Promise<boolean>
  chooseProjectIcon(id: string): Promise<void>
  removeProject(id: string): Promise<void>
  removeProjectVersion(id: string, versionId: string): Promise<void>
  skins(): Promise<Skin[]>
  /** Sans chemins, ouvre le choix de fichiers. Renvoie le nombre de skins ajoutés. */
  addSkins(paths?: string[]): Promise<number>
  /** Cherche dans la galerie en ligne. `after` : suite d'une page. */
  browseSkins(o: { query: string; sort: 'popular' | 'recent'; after?: string; /** Cherche aussi un joueur de ce nom. */ players?: boolean }): Promise<CommunityPage>
  /** Ajoute un skin de la communauté à la collection. */
  keepSkin(s: { texture: string; name?: string; slim: boolean }): Promise<Skin>
  updateSkin(id: string, p: { name?: string; slim?: boolean }): Promise<void>
  removeSkin(id: string): Promise<void>
  /** Change le skin du compte connecté. */
  wearSkin(id: string): Promise<void>
  /** Copie le skin dans Téléchargements et ouvre l'endroit où le choisir. Renvoie le nom du fichier. */
  exportSkin(id: string, where: 'launcher' | 'web'): Promise<string>
  /** Efface les fichiers du jeu devenus inutiles. Renvoie les octets gagnés. */
  clean(): Promise<number>
  /** Rapport à joindre à un signalement, sans données personnelles. */
  report(id?: string): Promise<string>
  ignoreMissing(id: string, file: string): Promise<void>
  /** Vérifie puis enregistre la clé CurseForge. Vide = l'oublier. */
  setCurseforgeKey(key: string): Promise<void>
  project(projectId: string): Promise<Project>
  projectVersions(projectId: string, kind: ProjectKind, mcVersion?: string, loader?: Loader): Promise<ProjectVersion[]>
  dismissCrash(id: string): Promise<void>
  play(id: string, demo: boolean, world?: string, server?: string): Promise<void>
  /** Prépare l'instance dans le launcher officiel de Minecraft, puis l'ouvre. Faux si le joueur l'arrête avant. */
  playOfficial(id: string, server?: string): Promise<boolean>
  rustInfo(id: string): Promise<RustInfo>
  /** Regarde ce que donneraient les mods de l'instance, convertis pour Horizon. */
  rustMods(id: string): Promise<RustMod[]>
  /** Convertit ces mods de l'instance. Rend les noms de ceux qui n'ont pas pu l'être. */
  convertMods(id: string, projectIds: string[]): Promise<string[]>
  /** Télécharge Horizon chez ses auteurs, le vérifie et l'installe. */
  installRust(): Promise<void>
  /** Demande où est rangé Horizon. Faux si le joueur annule. */
  chooseRust(): Promise<boolean>
  /** Ouvre la fenêtre d'Horizon, pour s'y connecter. */
  openRust(): Promise<void>
  /** Fiche d'un mod .hmod. Sans chemin, demande le fichier ; null si le joueur annule. */
  readRustMod(path?: string): Promise<{ path: string; mod: RustFile } | null>
  /** Ajoute ce mod à l'instance, pour Horizon. */
  addRustMod(id: string, path: string): Promise<RustFile>
  removeRustMod(id: string, modId: string): Promise<void>
  /** Ouvre une copie du monde, ou le menu du jeu, avec Horizon. `fresh` : refait une copie neuve. */
  playRust(id: string, world?: string, fresh?: boolean): Promise<void>
  /** Ferme le jeu, ou arrête son lancement. */
  stop(id: string): Promise<void>
  logs(id: string): Promise<string[]>
  search(q: SearchQuery): Promise<SearchResult>
  installProject(instanceId: string, projectId: string, kind: ContentKind, versionId?: string): Promise<string[]>
  installModpack(projectId: string, versionId?: string): Promise<Instance>
  importMrpack(): Promise<Instance | null>
  /** Instances des autres launchers installés sur cet ordinateur. */
  findForeign(): Promise<ForeignInstance[]>
  /** Cherche dans un dossier choisi par le joueur. Vide s'il annule. */
  findForeignIn(): Promise<ForeignInstance[]>
  importForeign(key: string): Promise<Instance>
  toggleContent(id: string, kind: ContentKind, file: string, enabled: boolean): Promise<void>
  removeContent(id: string, kind: ContentKind, file: string): Promise<void>
  saveSettings(s: Partial<Settings>): Promise<void>
  login(): Promise<AccountInfo>
  reopenLogin(): Promise<void>
  cancelLogin(): Promise<void>
  logout(): Promise<void>
  openExternal(url: string): Promise<void>
  /** Copie les données de la version téléchargée sur GitHub. */
  takeFormer(): Promise<void>
  dismissTask(id: string): Promise<void>
}
export interface Events {
  /** Alerte ; `show` ouvre la page Serveurs, ou le projet donné. */
  alert: { text: string; show?: boolean; project?: string }
  /** Seulement ce qui a changé. */
  state: Partial<AppState>
  log: { id: string; lines: string[] }
}
