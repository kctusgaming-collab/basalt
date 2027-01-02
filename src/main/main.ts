import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, nativeTheme, net, Notification, powerSaveBlocker, protocol, safeStorage, shell, session } from 'electron'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { release, totalmem } from 'node:os'
import { isAbsolute, join, parse } from 'node:path'
import { Rust, readHmod, checkModrinthKey, publishInfo, publishVersion, createPage, LIBRARIES, modMeta, installHorizon, killTree, cancellable, Cancelled, checkStop, transferable, exportAll, peekTransfer, importAll, checkToken, checkList, Lists, applyLive, directLink, Discord, DISCORD_ID, fetchLive, liveMark, Options, publishLive, stageLive, leftBehind, takeOver, GAME_BROKEN, GAME_NEEDS, GAME_READY, Searches, type Outcome, Hosting, isHost, addToOfficial, applyPack, auth, clean, CLIENT_ID, crashReport, CURSEFORGE_KEY, CurseForge, curseManifest, diagnose, isCurse, isOwn, Community, acceptInvite, addGameServer, readInvite, Sessions, watch, writeInvite, type Watch, mergeArt, pingServer, Servers, Projects, readSkin, officialRuns, packFiles, redact, refused, storage, findUpdate, FOLDERS, importForeign, Instances, latestLoader, loaderVersions, launch, lock, Modrinth, parseServer, Mojang, Saves, scanFolder, scanLaunchers, setFetch, skinHeight, Skins, wearSkin, writeJson, type AppUpdate, type Foreign, type Progress } from '../core'
import { fr, lang, setLang, tr } from '../shared/i18n'
import { openOfficial } from './official'
import { finishUpdate, prepareUpdate } from './update'
import type { ContentKind, Api, AppState, Diagnosis, Events, ForeignInstance, Invite, Received, Settings, Task } from '../shared/types'

// Sans ce nom, Windows n'affiche aucune alerte. Le Store donne déjà le sien.
if (process.platform === 'win32' && !process.windowsStore) app.setAppUserModelId('app.basalt.launcher')
if (process.env.BASALT_DATA) app.setPath('userData', process.env.BASALT_DATA)
/** Installé depuis le Microsoft Store : Windows cacherait nos fichiers aux autres programmes et les effacerait avec l'application. */
const store = !!process.windowsStore
const root = store && !process.env.BASALT_DATA ? join(app.getPath('home'), 'Basalt') : join(app.getPath('userData'), 'data')

// Java ouvre ses liaisons internes dans le dossier temporaire, ce qui échoue dans la zone à part du Store.
if (store) { const temp = join(root, 'temp'); try { mkdirSync(temp, { recursive: true }); process.env.TEMP = process.env.TMP = temp } catch { /* dossier refusé */ } }

/** Données de la version téléchargée sur GitHub, que celle du Store peut reprendre. */
const former = process.env.BASALT_FORMER ?? (store ? join(app.getPath('appData'), 'Basalt', 'data') : '')

/** Journal de démarrage, écrit sans attendre pour rester lisible même si l'application se fige. */
const startLog = join(app.getPath('userData'), 'demarrage.log')
const t0 = Date.now()
const note = (text: string) => { try { appendFileSync(startLog, `${String(Date.now() - t0).padStart(6)} ms  ${text}\n`) } catch { /* disque plein ou protégé */ } }
const mojang = new Mojang(root)
const instances = new Instances(root)
const saves = new Saves(instances)
const rust = new Rust(root)
const options = new Options(root, instances)
const discord = new Discord(DISCORD_ID)
const skins = new Skins(root)
const pixels = (png: Buffer) => { const i = nativeImage.createFromBuffer(png); return i.isEmpty() ? null : i.toBitmap() }
const servers = new Servers(root)
const lists = new Lists(root)
const hosting = new Hosting({
  root, instances, mojang, onLog: (id, l) => addLog(id, l), logs: id => logs.get(id) ?? [], onChange: () => { awake(); push() },
  onCrash: (id, d) => { if (d) { crashes.set(id, d); void instances.get(id).then(i => alert(fr`${i.name} s'est arrêté`, tr(d.title)), () => {}) } else crashes.delete(id); push() },
  backup: async id => { const { name } = await instances.get(id); await task(`Sauvegarde de ${name}`, id, step => hosting.freeze(id, () => saves.autoBackup(id, step('Sauvegarde des mondes')))) },
  async restart(id, why) { const { name } = await instances.get(id); alert(fr`${name} a planté, Basalt le rouvre`, tr(why)); await openHost(id, true) },
  onEmpty: (id, minutes) => void instances.get(id).then(i => alert(fr`${i.name} s'est arrêté`, fr`Personne n'y jouait depuis ${minutes} minutes.`), () => {}),
})
const searches = new Searches({
  root, instances, onChange: () => push(), trial: id => tryOnce(id),
  async abort(id) { trying.get(id)?.(); if (isHost(id)) await hosting.stop(id, true) },
  onEnd(id, view, error) {
    if (error) { note(`recherche arrêtée : ${error.message}`); alert(fr`La recherche du mod en cause s'est arrêtée`, tr(error.message)) }
    else if (view) {
      void (async () => {
        const { name } = await instances.get(id)
        if (view.result!.kind === 'needs') crashes.set(id, await diagnose(instances, await instances.get(id), logs.get(id) ?? []))
        push()
        alert(name, view.result!.kind === 'mods' ? fr`Le mod en cause est trouvé.` : fr`La recherche du mod en cause est finie.`)
      })().catch(() => {})
    }
  },
})
/** Arrête l'essai en cours. */
const trying = new Map<string, () => void>()
/** Lance le jeu ou le serveur, attend de savoir s'il plante, puis le ferme. */
async function tryOnce(id: string): Promise<Outcome> {
  const inst = await instances.get(id), needs = () => (logs.get(id) ?? []).some(l => GAME_NEEDS.test(l))
  logs.set(id, [])
  if (isHost(id)) return task(`Essai de ${inst.name}`, id, async step => await hosting.trial(id, step) === 'ok' ? 'ok' : needs() ? 'needs' : 'crash')
  running.set(id, null)
  push()
  try {
    if (account) await saveAccount(await auth.refresh(CLIENT_ID, account))
    let tell!: (o: Outcome) => void, sure = false
    const told = new Promise<Outcome>(ok => { tell = ok })
    const later = (o: Outcome, ms: number) => { if (sure && o === 'ok') return; sure = true; setTimeout(() => tell(o), ms) }
    const child = await task(`Essai de ${inst.name}`, id, step => launch({
      inst, root, gameDir: instances.gameDir(id), mojang, session: account, step, onLoader: v => instances.update(id, i => { i.loaderVersion = v }),
      onLog: l => { addLog(id, l); for (const x of l) if (GAME_NEEDS.test(x)) later('needs', 2000); else if (GAME_BROKEN.test(x)) later('crash', 3000); else if (GAME_READY.test(x)) later('ok', 12_000) },
    }))
    const closed = new Promise<void>(ok => child.once('close', () => ok()))
    running.set(id, child)
    trying.set(id, () => child.kill('SIGKILL'))
    push()
    // Fermé trop tôt : planté. Une fenêtre figée compte aussi, après huit minutes.
    const limit = setTimeout(() => tell('crash'), 8 * 60_000)
    child.once('close', code => tell(needs() ? 'needs' : code || !sure ? 'crash' : 'ok'))
    const out = await told
    clearTimeout(limit)
    child.kill('SIGKILL')
    await closed
    return out
  } finally { trying.delete(id); running.delete(id); await skipRuns(id).catch(() => {}); push() }
}
async function openHost(id: string, again = false) {
  const inst = await instances.get(id)
  if (searches.busy(id)) throw new Error(SEARCHING)
  // Relancé après un plantage, il garde son journal : le joueur peut voir ce qui s'est passé.
  if (!hosting.running(id) && !again) logs.set(id, [])
  await task(`Ouverture de ${inst.name}`, id, async step => {
    if (inst.autoBackup && !hosting.running(id)) await saves.autoBackup(id, step('Sauvegarde des mondes'))
    await hosting.start(id, step, { again })
  })
}
const SEARCHING = "Termine d'abord la recherche du mod en cause"
/** L'ordinateur ne s'endort pas tant qu'un serveur est ouvert. */
let blocker: number | null = null
function awake() {
  if (hosting.running() === (blocker !== null)) return
  if (blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else { powerSaveBlocker.stop(blocker); blocker = null }
}
const sessions = new Sessions(root, instances)
const community = new Community(root, pixels)
const projects = new Projects(root, instances, square)
const modrinth = new Modrinth(root, instances)
const settingsFile = join(root, 'settings.json')
let curseKey = ''
const curse = new CurseForge(root, instances, modrinth, () => curseKey || CURSEFORGE_KEY)
const curseFile = join(root, 'curseforge.bin')
/** Clé GitHub du joueur, pour lire ses dépôts privés. */
let githubKey = ''
const githubFile = join(root, 'github.bin')
/** Clé Modrinth du joueur, pour publier ses mods. */
let modrinthKey = ''
const modrinthFile = join(root, 'modrinth.bin')
const accountFile = join(root, 'account.bin')

const totalMemoryMb = Math.floor(totalmem() / 1048576)
let settings: Settings = { look: 'panorama', icons: false, theme: 'dark', accent: 'soufre', hideOnLaunch: false, rest: true, openLogs: false, rust: false, copyOptions: 'new', discord: true, backupOnUpdate: true, language: 'system', zoom: 1, animations: true, guided: false, backups: 'off', defaultMemoryMb: Math.min(4096, Math.max(1024, Math.floor(totalMemoryMb / 2 / 512) * 512)) }
let account: auth.Account | null = null
let win: BrowserWindow | null = null
let quitting = false
let hiddenByGame = false
let loginAbort: AbortController | null = null
let loginUrl = ''
const running = new Map<string, ChildProcess | null>()
const logs = new Map<string, string[]>()
const crashes = new Map<string, Diagnosis>()
let update: AppUpdate | null = null
/** Dernières erreurs montrées au joueur, pour le rapport de problème. */
const errors: string[] = []
const stopped = new Set<string>()
const tasks = new Map<string, Task>()

const send = <K extends keyof Events>(name: K, data: Events[K]) => { if (win && !win.isDestroyed()) win.webContents.send(name, data) }
const state = async (): Promise<AppState> => ({
  instances: await instances.list(), hosts: await hosting.list(), projects: await projects.list(), lists: await lists.list(), incoming, running: [...running.keys()], stopping: [...stopping], settings, tasks: [...tasks.values()], update: update && { version: update.version, page: update.page }, crashes: Object.fromEntries(crashes), searches: searches.list(),
  account: account && { name: account.name, uuid: account.uuid }, canLogin: !!CLIENT_ID, canDiscord: !!DISCORD_ID, curseforge: curseKey ? 'player' : CURSEFORGE_KEY ? 'basalt' : null, github: !!githubKey, modrinth: !!modrinthKey, totalMemoryMb, store, former: former ? await leftBehind(former, root) : 0, dataDir: root, version: app.getVersion(), platform: process.platform, fullscreen: !!win && !win.isDestroyed() && win.isFullScreen(),
})
let pending: NodeJS.Timeout | null = null
/** Regroupe les mises à jour : au plus une toutes les 100 ms. */
const push = () => { void presence(); whole = true; later() }
/** L'avancement d'une tâche n'oblige pas à relire toutes les instances. */
const pushTasks = () => later()
let whole = false, turn: Promise<unknown> = Promise.resolve()
const later = () => { pending ??= setTimeout(() => { pending = null; turn = turn.then(sendChanges).catch(e => note(`état non envoyé : ${(e as Error).message}`)) }, 100) }
/** Ce que l'interface a déjà reçu, pour ne lui envoyer que ce qui change. */
const known = new Map<string, string | undefined>()
async function sendChanges() {
  if (asleep) return
  const all = whole; whole = false
  const now: Partial<AppState> = all ? await state() : { tasks: [...tasks.values()] }, next = Object.entries(now).filter(([k, v]) => { const s = JSON.stringify(v), same = known.has(k) && known.get(k) === s; known.set(k, s); return !same })
  if (next.length) send('state', Object.fromEntries(next))
}

/** Heure de début des parties en cours, pour Discord. */
const since = new Map<string, number>()
async function presence() {
  const id = [...since.keys()].at(-1), i = id && settings.discord ? await instances.get(id).catch(() => null) : null
  discord.set(i ? { details: i.name, state: `Minecraft ${i.mcVersion}${i.loader === 'vanilla' ? '' : ` · ${i.loader === 'neoforge' ? 'NeoForge' : i.loader[0].toUpperCase() + i.loader.slice(1)}`}`, start: since.get(id!)! } : null)
}

async function task<T>(title: string, instanceId: string | undefined, fn: (step: (label: string) => Progress) => Promise<T>): Promise<T> {
  const t: Task = { id: randomUUID(), title, step: '', done: 0, total: 0, status: 'running', instanceId }
  tasks.set(t.id, t)
  push()
  try {
    const result = await fn(label => (done, total) => { Object.assign(t, { step: label, done, total }); pushTasks() })
    t.status = 'done'
    setTimeout(() => { tasks.delete(t.id); push() }, 2000)
    return result
  } catch (e) {
    if (e instanceof Cancelled) tasks.delete(t.id)
    else Object.assign(t, { status: 'error', error: (e as Error).message })
    throw e
  } finally { push() }
}

/** Lancements en cours de préparation, que le joueur peut arrêter. */
const launching = new Map<string, AbortController>()
/** Instances ouvertes en Rust, par Horizon. */
const rusty = new Set<string>()
/** Instances dont l'arrêt est demandé, mais pas encore fini. */
const stopping = new Set<string>()
/** Tâche que le bouton « Arrêter » interrompt. Renvoie null si le joueur s'en est servi. */
async function launchTask<T>(title: string, id: string, fn: (step: (label: string) => Progress, signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const ctl = new AbortController()
  launching.set(id, ctl)
  try {
    return await task(title, id, step => {
      for (const t of tasks.values()) if (t.instanceId === id && t.title === title && t.status === 'running') t.stop = true
      push()
      return fn(step, ctl.signal)
    })
  } catch (e) {
    if (e instanceof Cancelled) return null
    throw e
  } finally { launching.delete(id); stopping.delete(id) }
}

/** Les essais accélèrent les tâches de fond. */
const pace = (ms: number) => ms / (Number(process.env.BASALT_PACE) || 1)
const memory = (n: unknown) => Math.min(totalMemoryMb, Math.max(512, Math.round(Number(n)) || settings.defaultMemoryMb))
const size = (n: unknown) => Math.min(7680, Math.max(320, Math.round(Number(n)))) || undefined
const cleanSettings = (s: Partial<Settings>): Settings => ({
  defaultMemoryMb: memory(s.defaultMemoryMb),
  theme: s.theme === 'system' || s.theme === 'light' ? s.theme : 'dark',
  // Classique a rejoint Atelier, qui a gardé sa barre avec les noms.
  look: (s.look as string) === 'classique' ? 'atelier' : (['panorama', 'atelier', 'orgues'] as const).find(l => l === s.look) ?? 'panorama',
  // Avant ce choix, Atelier n'avait que des logos : il les garde.
  icons: typeof s.icons === 'boolean' ? s.icons : s.look === 'atelier',
  accent: (['soufre', 'lichen', 'lagon', 'braise', 'lilas'] as const).find(a => a === s.accent) ?? 'soufre',
  hideOnLaunch: s.hideOnLaunch === true,
  rest: s.rest !== false,
  openLogs: s.openLogs === true,
  rust: s.rust === true,
  copyOptions: (s.copyOptions as unknown) === true ? 'new' : s.copyOptions === 'new' || s.copyOptions === 'all' ? s.copyOptions : 'off',
  discord: s.discord !== false,
  backupOnUpdate: s.backupOnUpdate !== false,
  language: s.language === 'fr' || s.language === 'en' ? s.language : 'system',
  animations: s.animations !== false,
  guided: s.guided === true,
  backups: s.backups === 'day' || s.backups === 'week' ? s.backups : 'off',
  backupDir: typeof s.backupDir === 'string' && isAbsolute(s.backupDir) ? s.backupDir : undefined,
  lastBackup: Number(s.lastBackup) || undefined,
  order: Array.isArray(s.order) ? [...new Set(s.order.filter(x => typeof x === 'string'))].slice(0, 2000) : undefined,
  zoom: [0.9, 1, 1.1, 1.25].find(z => z === s.zoom) ?? 1,
  seen: typeof s.seen === 'string' && /^\d+(\.\d+){2}$/.test(s.seen) ? s.seen : undefined,
})
const colors = () => settings.look === 'panorama' ? { color: '#14171b', symbolColor: '#ffffff' } : settings.look === 'orgues' ? { color: '#0c414a', symbolColor: '#ffffff' }
  : nativeTheme.shouldUseDarkColors ? { color: settings.look === 'atelier' ? '#151929' : '#14171b', symbolColor: '#a9b1ba' } : { color: settings.look === 'atelier' ? '#ffffff' : '#e7eaed', symbolColor: '#4c5661' }
/** Barre de fenêtre de Windows : transparente, le décor passe derrière les boutons. Aussi haute que le menu, pour être sur la même ligne. */
const overlay = () => ({ color: '#00000000', symbolColor: asleep ? '#ffffff' : colors().symbolColor, height: Math.round((settings.look === 'panorama' ? 68 : 40) * settings.zoom) })
/** Place des boutons de la fenêtre sur Mac. */
const lights = () => settings.look === 'panorama' ? { x: 18, y: Math.round(34 * settings.zoom) - 7 } : settings.look === 'atelier' && settings.icons ? { x: Math.round(39 * settings.zoom) - 28, y: 14 } : { x: 16, y: 14 }
function applyTheme() {
  nativeTheme.themeSource = settings.theme
  if (!win || win.isDestroyed()) return
  win.setBackgroundColor(colors().color)
  win.webContents.setZoomFactor(settings.zoom)
  if (process.platform === 'darwin') win.setWindowButtonPosition(lights())
  else win.setTitleBarOverlay(overlay())
}
/** Vrai pendant un export ou un import complet : rien ne doit changer sous nos pieds. */
let moving = false
const still = () => { if (moving) throw new Error("Attends la fin de l'export ou de l'import de Basalt") }
async function move<T>(title: string, fn: (step: (label: string) => Progress) => Promise<T>): Promise<T> {
  still()
  if (running.size) throw new Error("Ferme d'abord le jeu")
  if (hosting.running()) throw new Error("Arrête d'abord le serveur")
  if ([...tasks.values()].some(t => t.status === 'running')) throw new Error('Attends la fin des téléchargements en cours')
  moving = true
  try { return await task(title, undefined, fn) } finally { moving = false; push() }
}
/** Fichier d'export ouvert par le joueur, en attente de son choix. */
let transfer = ''
const inMo = (p: Progress): Progress => (done, total) => p(Math.round(done / 1048576), Math.ceil(total / 1048576))
const idle = (id: string) => { still(); if (searches.busy(id)) throw new Error(SEARCHING); hosting.idle(id); if (running.has(id)) throw new Error("Ferme d'abord le jeu") }

async function saveAccount(a: auth.Account | null) {
  account = a
  if (!a) await rm(accountFile, { force: true })
  // Sans chiffrement fourni par le système, le compte n'est gardé qu'en mémoire.
  else if (safeStorage.isEncryptionAvailable()) { await mkdir(root, { recursive: true }); await writeFile(accountFile, safeStorage.encryptString(JSON.stringify(a))) }
  push()
}

function addLog(id: string, lines: string[]) {
  const all = logs.get(id) ?? []
  all.push(...lines)
  if (all.length > 5000) all.splice(0, all.length - 5000)
  logs.set(id, all)
  send('log', { id, lines })
}

const importPack = (path: string) => task('Import du modpack', undefined, step => (/\.mrpack$/i.test(path) ? modrinth : curse).importPack(path, settings.defaultMemoryMb, step))

/** Ce qui a déjà été montré du journal d'une partie faite dans le launcher officiel. */
const followed = new Map<string, { key: string; lines: number }>()
/** Ignore les parties déjà jouées : seules les prochaines, dans le launcher officiel, seront comptées. */
async function skipRuns(id: string) {
  const runs = await officialRuns(instances.gameDir(id), 0)
  await instances.update(id, i => { if (i.official) { i.official.since = Date.now(); for (const r of runs) i.official.seen[r.key] = 86400 } })
}

/** Compte les parties faites dans le launcher officiel, montre leur journal et explique leurs plantages. */
async function followOfficial() {
  for (const inst of await instances.list()) {
    if (!inst.official || running.has(inst.id)) continue
    const dir = instances.gameDir(inst.id), { since, seen } = inst.official
    const runs = (await officialRuns(dir, since)).filter(r => r.seconds > (seen[r.key] ?? -1))
    const report = await crashReport(dir, since), last = runs.at(-1)
    if (last) {
      const f = followed.get(inst.id), more = f?.key === last.key
      addLog(inst.id, more ? last.lines.slice(f.lines) : [fr`——— Partie dans le launcher officiel ———`, ...last.lines])
      followed.set(inst.id, { key: last.key, lines: last.lines.length })
    }
    if (report) crashes.set(inst.id, await diagnose(instances, inst, [...(last?.lines ?? logs.get(inst.id) ?? []), ...report.lines]))
    else if (last && refused(last.lines)) crashes.set(inst.id, await diagnose(instances, inst, last.lines))
    if (!last && !report) continue
    if (settings.copyOptions === 'all') await options.remember(inst.id).catch(() => {})
    await instances.update(inst.id, i => {
      const o = i.official!
      for (const r of runs) { i.playSeconds += r.seconds - (o.seen[r.key] ?? 0); o.seen[r.key] = r.seconds; i.lastPlayed = Math.max(i.lastPlayed ?? 0, Math.round(r.end)) }
      if (report) o.since = report.at
      // Une centaine de parties suffit : les plus vieux journaux ne changent plus.
      o.seen = Object.fromEntries(Object.entries(o.seen).slice(-100))
    })
    push()
  }
}

/** Instances trouvées ailleurs. L'interface n'en reçoit que la clé, jamais un chemin à copier. */
const foreign = new Map<string, Foreign>()
const listForeign = (all: Foreign[]): ForeignInstance[] => all.map(f => {
  const key = [...foreign].find(([, k]) => k.gameDir === f.gameDir && k.name === f.name && k.mcVersion === f.mcVersion)?.[0] ?? randomUUID()
  foreign.set(key, f)
  return { key, launcher: f.launcher, name: f.name, mcVersion: f.mcVersion, loader: f.loader, lastPlayed: f.lastPlayed, problem: f.problem }
})

/** Enregistre une image comme icône carrée de l'instance. */
/** Image carrée de 256 pixels au format PNG, ou null si elle est illisible. */
function square(data: Buffer): Buffer | null {
  const image = nativeImage.createFromBuffer(data)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize(), side = Math.min(width, height)
  return image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side }).resize({ width: 256, height: 256 }).toPNG()
}

async function setIcon(id: string, path: string): Promise<void> {
  const png = square(await readFile(path))
  if (!png) throw new Error('Image illisible')
  await writeFile(join(instances.path(id), 'icon.png'), png)
  await instances.update(id, i => { i.icon = `basalt://app/icon/${id}?v=${Date.now()}` })
}

/** Fait d'une image le décor de l'instance. */
async function setArt(id: string, path: string): Promise<void> {
  const image = nativeImage.createFromBuffer(await readFile(path))
  if (image.isEmpty()) throw new Error('Image illisible')
  const { width, height } = image.getSize(), scale = Math.min(1, 1920 / Math.max(width, height))
  await writeFile(join(instances.path(id), 'art.png'), (scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }) : image).toPNG())
  await instances.update(id, i => { i.art = { ...i.art, image: `basalt://app/art/${id}?v=${Date.now()}` } })
  push()
}

let incoming: string | undefined
const sharedFile = (args: string[]) => args.find(a => /\.basalt$/i.test(a) && isAbsolute(a))

/** Ajoute le serveur au menu Multijoueur de l'instance : le launcher officiel ne sait pas le rejoindre tout seul. */
const listServer = async (id: string, address: string) => addGameServer(instances.gameDir(id), { name: (await servers.list()).find(s => s.address === address)?.name ?? address, address }).catch(e => note(`serveur non ajouté : ${(e as Error).message}`))

/** Demande au joueur s'il accepte une invitation, puis installe l'instance et ajoute le serveur. */
async function acceptCard(path: string, card: Invite): Promise<Received | null> {
  if (card.live) {
    const all = await instances.list(), mine = all.find(i => i.share?.id === card.live!.id), known = all.find(i => i.follow?.id === card.live!.id)
    if (mine) throw new Error(`C'est l'instance que tu partages : ${mine.name}`)
    if (known) {
      await instances.update(known.id, i => { i.follow!.file = path; i.follow!.link = card.live!.link ?? i.follow!.link })
      await stageLive(instances, known.id, path)
      return { id: known.id, added: 0, invite: { name: known.name, again: true } }
    }
  }
  const r = await dialog.showMessageBox(win!, {
    type: 'question', buttons: [fr`Annuler`, fr`Installer`], defaultId: 1, cancelId: 0, message: fr`Installer « ${card.name} » ?`,
    detail: `${card.server ? fr`Cette invitation contient une instance Minecraft ${card.mcVersion} et le serveur ${card.server.name} (${card.server.address}).` : fr`Cette invitation contient une instance Minecraft ${card.mcVersion}.`} ${fr`Un mod est un programme : accepte seulement ceux des personnes en qui tu as confiance.`}${card.live ? ` ${fr`Elle suivra celle de ton ami : Basalt te proposera chacun de ses changements.`}` : ''}`,
  })
  if (r.response !== 1) return null
  const inst = await task(`Installation de ${card.name}`, undefined, step => acceptInvite({ modrinth, instances, path, card, memoryMb: settings.defaultMemoryMb, step, icon: async (id, data) => {
    const png = square(data)
    if (!png) return
    await writeFile(join(instances.path(id), 'icon.png'), png)
    await instances.update(id, i => { i.icon = `basalt://app/icon/${id}?v=${Date.now()}` })
  } }))
  if (settings.copyOptions !== 'off') await instances.copyOptions(inst.id)
  push()
  if (card.server) { await servers.invite(card.server, inst.id); await addGameServer(instances.gameDir(inst.id), card.server) }
  return { id: inst.id, added: 0, invite: { name: inst.name, server: card.server?.name } }
}

/** Date des fichiers suivis et dernier passage sur les liens, pour ne pas tout relire à chaque fois. */
const seenFiles = new Map<string, number>(), seenLinks = new Map<string, number>(), seenMarks = new Map<string, string>()
const LINK_EVERY = 30 * 60_000
/** Cherche une nouvelle version de l'instance d'un ami. */
async function checkFollow(id: string, now: boolean): Promise<boolean> {
  const inst = await instances.get(id), { follow } = inst
  if (!follow) return false
  let problem: Error | undefined, next = follow.next
  const at = follow.file && await stat(follow.file).then(s => s.mtimeMs, () => undefined)
  if (at && (now || seenFiles.get(id) !== at)) {
    // Un fichier encore en cours de copie est illisible : on le relira au prochain passage.
    try { next = await stageLive(instances, id, follow.file!) ?? next; seenFiles.set(id, at) } catch (e) { problem = e as Error }
  }
  if (follow.link && (now || Date.now() - (seenLinks.get(id) ?? 0) > pace(LINK_EVERY))) {
    seenLinks.set(id, Date.now())
    const tmp = join(root, 'tmp', `${randomUUID()}.basalt`)
    try {
      const got = await fetchLive(follow.link, tmp, follow.etag)
      if (got) {
        const card = await readInvite(tmp)
        if (card?.live?.id !== follow.id) throw new Error("Ce lien ne mène plus au fichier partagé")
        next = await stageLive(instances, id, tmp) ?? next
        await instances.update(id, i => { if (i.follow) i.follow.etag = got.etag })
      }
      problem = undefined
    } catch (e) { problem = e as Error } finally { await rm(tmp, { force: true }) }
  }
  if (now && problem) throw problem
  if (now && !at && !follow.link) throw new Error('Le fichier partagé est introuvable. Demande à ton ami de te le renvoyer.')
  if (next && next.rev !== follow.next?.rev) {
    push()
    if (!now && !running.size) alert(fr`${inst.name} a une nouvelle version`, fr`Ouvre l'instance pour voir ce que ton ami a changé.`)
  }
  return !!next
}
const publish = (id: string) => lock(`share:${id}`, async () => {
  const i = await instances.get(id)
  await publishLive({ root, modrinth, instances, id, loaderVersion: i.loader === 'vanilla' ? undefined : i.loaderVersion ?? await latestLoader(root, i.loader, i.mcVersion) })
  push()
})
/** Envoie les changements des instances partagées, et cherche ceux des amis. */
async function followShares() {
  if (moving) return
  for (const i of await instances.list()) {
    if ([...tasks.values()].some(t => t.instanceId === i.id && t.status === 'running')) continue
    if (i.follow) await checkFollow(i.id, false).catch(e => note(`suivi : ${(e as Error).message}`))
    if (!i.share) continue
    const mark = liveMark(i)
    // On attend que le joueur ait fini : le contenu doit être le même à deux passages.
    if (mark !== i.share.mark && seenMarks.get(i.id) === mark) await publish(i.id).catch(async e => {
      const problem = (e as Error).message
      if (problem !== i.share!.problem) { await instances.update(i.id, x => { if (x.share) x.share.problem = problem }); push() }
    })
    seenMarks.set(i.id, mark)
  }
}

/** Demande à GitHub avec la clé du joueur. Electron la transmettrait aux sites où GitHub renvoie : on suit donc ce renvoi sans elle. */
async function keyFetch(url: string, init: RequestInit): Promise<Response> {
  const headers = Object.fromEntries(new Headers(init.headers)), { authorization: _, ...rest } = headers
  const next = await new Promise<string | null>((done, fail) => {
    const r = net.request({ url, redirect: 'manual', cache: 'no-store' })
    for (const [k, v] of Object.entries(headers)) r.setHeader(k, v)
    r.on('redirect', (_s, _m, to) => { done(to); r.abort() })
    r.on('response', () => { done(null); r.abort() })
    r.on('error', fail)
    init.signal?.addEventListener('abort', () => { r.abort(); fail(new Error('Délai dépassé')) }, { once: true })
    r.end()
  })
  return next === null ? net.fetch(url, init) : net.fetch(next, { ...init, headers: new URL(next).host === 'api.github.com' ? headers : rest })
}

/** Cherche les nouvelles versions des projets reliés à GitHub, et les installe si le joueur l'a demandé. */
async function followProjects() {
  if (moving) return
  const linked = (await projects.list()).filter(p => p.github)
  // Sans clé, GitHub n'accepte que 60 demandes par heure : on les répartit entre les projets.
  const every = githubKey ? 5 : Math.max(10, linked.length * 3)
  for (const { id, name, github } of linked) {
    if (pace(every * 60_000) < Date.now() - (github!.checked ?? 0)) {
      const added = await projects.follow(id, githubKey).catch(e => { note(`GitHub : ${(e as Error).message}`); return 0 })
      push()
      if (added && !github!.auto) alert(fr`${name} a une nouvelle version`, fr`Ouvre le projet pour l'installer dans tes instances.`, id)
    }
    if (github!.auto) await installOwn(id)
  }
}
/** Met un projet à jour dans les instances libres ; les autres attendent le prochain passage. */
const failed = new Set<string>()
async function installOwn(id: string) {
  const p = await projects.get(id), done: string[] = []
  for (const i of await instances.list()) {
    if (!i.content.some(c => c.projectId === id) || running.has(i.id) || searches.busy(i.id) || [...tasks.values()].some(t => t.instanceId === i.id && t.status === 'running')) continue
    const updates = (await projects.checkUpdates(i.id)).filter(u => u.versionId.startsWith(`${id}:`))
    const mark = `${i.id} ${updates.map(u => u.versionId)}`
    // Une mise à jour ratée n'est pas retentée en boucle.
    if (updates.length && !failed.has(mark)) await api.applyUpdates(i.id, updates).then(() => done.push(i.name), e => { failed.add(mark); note(`mise à jour de ${p.name} : ${(e as Error).message}`) })
  }
  if (done.length) alert(fr`${p.name} est à jour`, done.join(', '), id)
}

/** Prévient par le système, ou dans la fenêtre si le joueur la regarde. */
function alert(title: string, body: string, project?: string) {
  if (win?.isFocused()) return send('alert', { text: `${title}. ${body}` })
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body })
  n.on('click', () => { const slept = asleep; if (slept) void wake(project ?? 'servers'); win?.show(); win?.focus(); if (!slept) send('alert', { text: title, show: true, project }) })
  n.on('failed', (_e, why) => { note(`alerte non affichée : ${why}`); send('alert', { text: `${title}. ${body}` }) })
  shownAlerts.add(n); n.on('close', () => shownAlerts.delete(n))
  n.show()
}
/** Sans cette liste, une alerte pourrait être oubliée par le moteur avant qu'on clique dessus. */
const shownAlerts = new Set<Notification>()
const watched = new Map<string, Watch>()
async function watchServers() {
  const list = (await servers.list()).filter(s => s.alertOpen || s.alertPlayers)
  for (const id of watched.keys()) if (!list.some(s => s.id === id)) watched.delete(id)
  // Sans connexion, tous les serveurs auraient l'air fermés, puis rouverts.
  if (!list.length || !net.isOnline()) return
  const found = await Promise.all(list.map(async s => ({ s, now: await pingServer(s.address) })))
  if (!net.isOnline()) return
  for (const { s, now } of found) {
    const [next, what] = watch(watched.get(s.id), now, s)
    watched.set(s.id, next)
    // En pleine partie, on ne dérange pas.
    if (what && !running.size) alert(what.kind === 'open' ? fr`${s.name} est de nouveau ouvert` : fr`Il y a du monde sur ${s.name}`, what.players > 1 ? fr`${what.players} joueurs sont en ligne.` : what.players ? fr`1 joueur est en ligne.` : fr`Tu peux y aller.`)
  }
}

let backing = false
/** Sauvegarde les mondes joués depuis la dernière fois, puis les copie dans le dossier choisi. */
async function backupNow(quiet = false): Promise<number> {
  if (backing) throw new Error('Une sauvegarde est déjà en cours')
  backing = true
  try {
    let count = 0
    const work = async (step: (label: string) => Progress) => {
      for (const i of await instances.list()) {
        if (running.has(i.id)) continue
        // Un monde écrit à l'instant est peut-être ouvert dans le launcher officiel : il attendra la prochaine fois, sauf si le joueur le demande.
        count += await saves.autoBackup(i.id, step('Sauvegarde des mondes'), quiet ? Date.now() - 10 * 60_000 : undefined)
      }
      for (const h of await instances.hosts()) count += await hosting.freeze(h.id, () => saves.autoBackup(h.id, step('Sauvegarde des mondes'))).catch(e => { note(`serveur non sauvegardé : ${(e as Error).message}`); return 0 })
      settings.lastBackup = Date.now()
      await writeJson(settingsFile, settings)
      if (settings.backupDir) { step('Copie des sauvegardes')(0, 0); for (const i of [...await instances.list(), ...await instances.hosts()]) await saves.copyBackups(i.id, settings.backupDir) }
    }
    if (quiet && !await somethingToSave()) { settings.lastBackup = Date.now(); await writeJson(settingsFile, settings); return 0 }
    await task('Sauvegarde des mondes', undefined, work)
    return count
  } finally { backing = false; push() }
}
const somethingToSave = async () => {
  if (settings.backupDir) return true
  for (const i of [...await instances.list(), ...await instances.hosts()]) { const { worlds, backups } = await saves.list(i.id); if (worlds.some(w => !backups.some(b => b.auto && b.world === w.folder && b.created >= w.modified))) return true }
  return false
}
const backupLater = async () => {
  if (moving) return
  const every = settings.backups === 'day' ? 86_400_000 : 7 * 86_400_000
  if (settings.backups !== 'off' && !running.size && Date.now() - (settings.lastBackup ?? 0) >= every) await backupNow(true)
}

/** Serveur à mettre dans une invitation : l'un des serveurs préférés, ou l'un de ceux du joueur. */
async function inviteServer(serverId?: string) {
  if (!serverId) return undefined
  const mine = (await hosting.list()).find(h => h.id === serverId), address = mine && (mine.live.internet ?? mine.live.home)
  if (mine && !address) throw new Error("Ce serveur n'a pas encore d'adresse")
  const server = mine ? { id: mine.id, name: mine.name, address: address! } : (await servers.list()).find(s => s.id === serverId)
  if (!server) throw new Error('Serveur inconnu')
  return server
}

/** Installe un mod, d'où qu'il vienne, avec ce dont il a besoin. Renvoie les titres ajoutés. */
async function installOne(instanceId: string, projectId: string, kind: ContentKind, step: (label: string) => Progress, versionId?: string): Promise<string[]> {
  if (!isOwn(projectId)) return (isCurse(projectId) ? curse : modrinth).install(instanceId, projectId, kind, step('Téléchargement'), versionId)
  const { title, needs } = await projects.install(instanceId, projectId, versionId), added = [title]
  for (const n of needs) added.push(...await modrinth.install(instanceId, n, 'mod', step('Téléchargement')).catch(e => { throw new Error(`${title} est installé, mais il lui manque une bibliothèque : ${(e as Error).message}`) }))
  return added
}

const api: Api = {
  // Une interface qui s'ouvre repart de zéro : elle recevra ensuite tout ce qui a pu changer entre-temps.
  state: () => { known.clear(); return state() },
  loaderVersions: (loader, mc) => loaderVersions(root, loader, mc),
  gameVersions: () => mojang.versions(),
  async easyVersion(modded) {
    const releases = (await mojang.versions()).filter(v => v.type === 'release').map(v => v.id)
    return modded ? modrinth.easyVersion(releases).catch(() => releases[0]) : releases[0]
  },
  async createInstance({ name, mcVersion, loader, loaderVersion }) {
    const kind = (['fabric', 'forge', 'neoforge', 'quilt'] as const).find(l => l === loader) ?? 'vanilla'
    const i = await instances.create({ name: String(name), mcVersion: String(mcVersion), loader: kind, loaderVersion: kind !== 'vanilla' && loaderVersion ? String(loaderVersion) : undefined, memoryMb: settings.defaultMemoryMb })
    if (settings.copyOptions !== 'off') await instances.copyOptions(i.id)
    push()
    return i
  },
  async updateInstance(id, p) {
    if (p.server?.trim() && !parseServer(p.server)) throw new Error('Adresse de serveur invalide. Exemple : play.exemple.fr')
    const i = await instances.update(id, i => {
      if (typeof p.name === 'string' && p.name.trim()) i.name = p.name.trim().slice(0, 60)
      if (p.memoryMb !== undefined) i.memoryMb = memory(p.memoryMb)
      if ('width' in p) i.width = p.width ? size(p.width) : undefined
      if ('height' in p) i.height = p.height ? size(p.height) : undefined
      if (p.fullscreen !== undefined) i.fullscreen = p.fullscreen === true
      if (p.autoBackup !== undefined) i.autoBackup = p.autoBackup === true
      if (p.server !== undefined) i.server = String(p.server).trim() || undefined
      if (p.loaderVersion && i.loader !== 'vanilla') i.loaderVersion = String(p.loaderVersion)
      if (p.favorite !== undefined) i.favorite = p.favorite === true || undefined
      if (p.ownOptions !== undefined) i.ownOptions = p.ownOptions === true || undefined
      if (p.group !== undefined) i.group = String(p.group).trim().slice(0, 40) || undefined
      if (typeof p.jvmArgs === 'string') i.jvmArgs = p.jvmArgs
    })
    push()
    return i
  },
  async deleteInstance(id) {
    idle(id)
    const inst = await instances.get(id)
    const r = await dialog.showMessageBox(win!, {
      type: 'warning', buttons: [fr`Garder`, fr`Supprimer l'instance`], defaultId: 0, cancelId: 0,
      message: fr`Supprimer « ${inst.name} » ?`, detail: fr`Ses mondes, ses mods et ses réglages seront effacés définitivement.`,
    })
    if (r.response !== 1) return false
    await instances.remove(id)
    push()
    return true
  },
  async openFolder(id) { await shell.openPath(instances.gameDir(id)) },
  async openDataFolder() { await mkdir(root, { recursive: true }); await shell.openPath(root) },
  async checkApp() {
    // Le Store s'occupe des mises à jour.
    if (store) return false
    update = await findUpdate(app.getVersion(), process.platform)
    push()
    return !!update
  },
  async updateApp() {
    const u = update
    if (!u) throw new Error('Basalt est déjà à jour')
    const ready = () => {
      if (running.size) throw new Error('Ferme Minecraft avant de mettre à jour Basalt')
      if (hosting.running()) throw new Error('Arrête ton serveur avant de mettre à jour Basalt')
      if ([...tasks.values()].some(t => t.status === 'running')) throw new Error('Attends la fin des téléchargements en cours')
    }
    ready()
    const install = await task(`Mise à jour vers Basalt ${u.version}`, undefined, step => prepareUpdate(u, step))
    ready()
    note(`installation de ${u.version}`)
    install()
    app.quit()
  },
  async duplicateInstance(id) {
    idle(id)
    const { name } = await instances.get(id)
    return task(`Copie de ${name}`, undefined, () => instances.duplicate(id))
  },
  async chooseIcon(id) {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] })
    if (r.canceled) return
    await setIcon(id, r.filePaths[0])
    push()
  },
  async clearIcon(id) {
    await instances.update(id, i => { i.icon = undefined })
    push()
  },
  async styleInstance(id, patch) {
    await instances.update(id, i => { i.art = mergeArt(i.art, patch) })
    push()
  },
  async chooseArt(id) {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] })
    if (r.canceled) return
    await setArt(id, r.filePaths[0])
  },
  async exportPack(id) {
    const inst = await instances.get(id)
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${inst.name.replace(/[\\/:*?"<>|]/g, '-')}.mrpack`, filters: [{ name: fr`Modpack Modrinth`, extensions: ['mrpack'] }] })
    if (r.canceled || !r.filePath) return null
    await task(`Export de ${inst.name}`, id, async () => modrinth.exportPack(id, r.filePath, inst.loader === 'vanilla' ? undefined : inst.loaderVersion ?? await latestLoader(root, inst.loader, inst.mcVersion)))
    return r.filePath
  },
  async importFiles(paths, instanceId) {
    const pack = paths.find(p => /\.mrpack$/i.test(p))
    if (pack) return importPack(pack)
    for (const p of paths) if (/\.zip$/i.test(p) && await curseManifest(p).catch(() => null)) return importPack(p)
    if (!instanceId) throw new Error("Ouvre d'abord une instance pour y déposer des mods")
    idle(instanceId)
    try { for (const p of paths) await modrinth.addFile(instanceId, p) } finally { push() }
    return null
  },
  worlds: id => saves.list(id),
  async allWorlds() { return (await Promise.all([...await instances.list(), ...await instances.hosts()].map(i => saves.overview(i.id)))).flat().sort((a, b) => b.modified - a.modified) },
  async saveList(o) { const l = await lists.save(o); push(); return l },
  async deleteList(id) { await lists.remove(id); push() },
  async checkList(id, instanceId) {
    const inst = await instances.get(instanceId)
    return checkList((await lists.get(id)).items, inst, i => api.projectVersions(i.projectId, i.kind, inst.mcVersion, inst.loader))
  },
  async installList(instanceId, items) {
    idle(instanceId)
    const inst = await instances.get(instanceId), added = new Set<string>(), manual: string[] = [], failed: { title: string; why: string }[] = []
    await task(`Ajout dans ${inst.name}`, instanceId, step => lock(`install:${instanceId}`, async () => {
      for (const [n, i] of items.entries()) {
        step(`Ajout de ${i.title}`)(n, items.length)
        // Un mod de la liste est peut-être déjà venu avec un autre qui en avait besoin.
        if ((await instances.get(instanceId)).content.some(c => c.projectId === i.projectId)) continue
        try {
          const got = await installOne(instanceId, i.projectId, i.kind, () => () => {})
          if (got.length) got.forEach(t => added.add(t)); else manual.push(i.title)
        } catch (e) { failed.push({ title: i.title, why: (e as Error).message }) }
      }
    }))
    return { added: [...added], manual, failed }
  },
  async backupWorld(id, folder) { if (!isHost(id)) idle(id); await task(`Sauvegarde de ${folder}`, id, () => hosting.freeze(id, () => saves.backup(id, folder))) },
  async restoreBackup(id, file) { await task('Restauration du monde', id, () => saves.restore(id, file)) },
  async deleteWorld(id, folder) { idle(id); for (const f of (await saves.folders(id, folder)).reverse()) await shell.trashItem(instances.child(id, 'saves', f)) },
  screenshots: id => saves.screenshots(id),
  async screenshot(id, file, action) {
    const path = instances.child(id, 'screenshots', file)
    if (action === 'copy') await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(await readFile(path))], { type: 'image/png' }) })])
    else if (action === 'trash') { const { mtimeMs } = await stat(path); await shell.trashItem(path); await rm(join(instances.path(id), 'thumbs', `${file}.${Math.round(mtimeMs)}.jpg`), { force: true }) }
    else await shell.openPath(path)
  },
  async cropScreenshot(id, file, box) {
    const path = instances.child(id, 'screenshots', file), image = nativeImage.createFromBuffer(await readFile(path))
    if (image.isEmpty()) throw new Error('Image illisible')
    const { width, height } = image.getSize(), part = (n: unknown) => Math.min(1, Math.max(0, Number(n) || 0))
    const x = Math.min(width - 1, Math.round(part(box.x) * width)), y = Math.min(height - 1, Math.round(part(box.y) * height))
    const cut = image.crop({ x, y, width: Math.max(1, Math.min(width - x, Math.round(part(box.w) * width))), height: Math.max(1, Math.min(height - y, Math.round(part(box.h) * height))) }).toPNG()
    const base = parse(file).name.replace(/-recadre(-\d+)?$/, '')
    for (let n = 1; ; n++) {
      const name = `${base}-recadre${n > 1 ? `-${n}` : ''}.png`, out = instances.child(id, 'screenshots', name)
      try { await writeFile(out, cut, { flag: 'wx' }) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue; throw e }
      // Elle se range juste à côté de l'original.
      const { atime, mtimeMs } = await stat(path)
      await utimes(out, atime, new Date(mtimeMs + n))
      return name
    }
  },
  screenshotArt: (id, file, into) => setArt(into, instances.child(id, 'screenshots', file)),
  async share(id, action, serverId) {
    const inst = await instances.get(id)
    if (isHost(id)) throw new Error('Instance inconnue')
    if (action === 'stop') { await instances.update(id, i => { i.share = undefined }); push(); return true }
    if (action === 'show') { if (inst.share) shell.showItemInFolder(inst.share.file); return true }
    if (action === 'send') { await task(`Envoi de ${inst.name}`, id, () => publish(id)); return true }
    if (inst.share) throw new Error('Cette instance est déjà partagée')
    const server = await inviteServer(serverId)
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], title: fr`Dossier partagé`, buttonLabel: fr`Partager ici` })
    if (r.canceled) return false
    const name = inst.name.replace(/[\\/:*?"<>|]/g, '-')
    let file = join(r.filePaths[0], `${name}.basalt`)
    for (let n = 2; await stat(file).catch(() => null); n++) file = join(r.filePaths[0], `${name} ${n}.basalt`)
    await instances.update(id, i => { i.share = { id: randomUUID(), file, server: server && { name: server.name, address: server.address } } })
    try { await task(`Partage de ${inst.name}`, id, () => publish(id)) } catch (e) { await instances.update(id, i => { i.share = undefined }); throw e }
    shell.showItemInFolder(file)
    return true
  },
  async shareLink(id, link) {
    const { share } = await instances.get(id), url = String(link).trim()
    if (!share) throw new Error("Cette instance n'est pas partagée")
    if (url) {
      if (!directLink(url)) throw new Error('Ce lien ne va pas. Copie le lien de partage du fichier, pas celui du dossier.')
      const tmp = join(root, 'tmp', `${randomUUID()}.basalt`)
      try {
        await fetchLive(url, tmp)
        if ((await readInvite(tmp))?.live?.id !== share.id) throw new Error("Ce lien ne donne pas le fichier de cette instance. Vérifie qu'il est ouvert à tous ceux qui ont le lien.")
      } finally { await rm(tmp, { force: true }) }
    }
    await instances.update(id, i => { if (i.share) i.share.link = url || undefined })
    await publish(id)
  },
  async follow(id, action) {
    if (action === 'check') return checkFollow(id, true)
    if (action === 'stop') { await instances.update(id, i => { i.follow = undefined }); await rm(join(instances.path(id), 'next.basalt'), { force: true }); push(); return true }
    idle(id)
    const { name } = await instances.get(id)
    await task(`Mise à jour de ${name}`, id, step => lock(`install:${id}`, () => applyLive({ root, instances, id, step, ready: async () => { idle(id); await saves.autoBackup(id, step('Sauvegarde des mondes')) } })))
    crashes.delete(id)
    push()
    return true
  },
  async checkUpdates(id) {
    const mine = await projects.checkUpdates(id), others = (await instances.get(id)).content.some(c => !isOwn(c.projectId))
    const [a, b] = others ? await Promise.all([modrinth.checkUpdates(id), curse.checkUpdates(id)]) : [[], []]
    // Les mods d'un modpack changent avec lui : un par un, ils pourraient ne plus aller ensemble.
    const { pack } = await instances.get(id), own = pack ? (await packFiles(instances, id)).files : {}
    return [...mine, ...a, ...b.filter(u => !a.some(x => x.kind === u.kind && x.file === u.file))].filter(u => !(`${FOLDERS[u.kind]}/${u.file}` in own))
  },
  async packUpdate(id) {
    const { pack } = await instances.get(id)
    if (!pack) return null
    const list = await (isCurse(pack.projectId) ? curse : modrinth).versions(pack.projectId, 'modpack'), now = list.find(v => v.id === pack.versionId)
    const to = list.find(v => v.type === 'release' || (now && now.type !== 'release'))
    return to && to.id !== pack.versionId && to.date > (now?.date ?? '') ? to : null
  },
  async updatePack(id, versionId) {
    idle(id)
    const inst = await instances.get(id), { pack } = inst
    if (!pack) throw new Error("Cette instance ne vient pas d'un modpack")
    await task(`Mise à jour de ${pack.title}`, id, step => lock(`install:${id}`, async () => {
      // La nouvelle version s'installe à part : tant qu'elle n'est pas complète, rien ne change.
      const side = join(root, 'tmp', randomUUID()), fresh = new Instances(side), m = new Modrinth(root, fresh)
      try {
        const next = await (isCurse(pack.projectId) ? new CurseForge(root, fresh, m, () => curseKey || CURSEFORGE_KEY) : m).installPack(pack.projectId, inst.memoryMb, step, String(versionId))
        idle(id)
        await saves.autoBackup(id, step('Sauvegarde des mondes'))
        step('Mise en place')(0, 1)
        await applyPack(instances, id, fresh, next.id)
      } finally { await rm(side, { recursive: true, force: true, maxRetries: 3 }) }
    }))
  },
  async changeVersion(id, mc, wanted) {
    idle(id)
    const inst = await instances.get(id), loader = (['fabric', 'forge', 'neoforge', 'quilt'] as const).find(l => l === wanted) ?? (wanted === 'paper' && isHost(id) ? 'paper' : 'vanilla')
    // Paper range les dimensions du monde autrement, et ses plugins ne sont pas des mods.
    if ((loader === 'paper') !== (inst.loader === 'paper') && inst.loader !== 'vanilla') throw new Error("Un serveur ne peut pas passer de mods à plugins. Crées-en un autre.")
    if (!(await mojang.versions()).some(v => v.id === mc)) throw new Error(`La version ${mc} de Minecraft n'existe pas`)
    if (mc === inst.mcVersion && loader === inst.loader) throw new Error("C'est déjà la version de cette instance")
    return task(`Passage de ${inst.name} en ${mc}`, id, step => lock(`install:${id}`, async () => {
      step('Recherche des mods')(0, 0)
      const loaderVersion = loader === 'vanilla' ? undefined : await latestLoader(root, loader, mc)
      const found = await Promise.all([modrinth.planMove(inst, mc, loader), curse.planMove(inst, mc, loader), projects.planMove(inst, mc, loader)])
      idle(id)
      await saves.autoBackup(id, step('Sauvegarde des mondes'))
      crashes.delete(id)
      return modrinth.move(id, { mcVersion: mc, loader, loaderVersion }, { plans: found.flatMap(f => f.plans), off: found.flatMap(f => f.off) }, step('Téléchargement'))
    }))
  },
  async detachPack(id) { await instances.update(id, i => { i.pack = undefined }); push() },
  skins: () => skins.list(),
  async addSkins(paths) {
    if (!paths) {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Skins', extensions: ['png'] }] })
      if (r.canceled) return 0
      paths = r.filePaths
    }
    for (const p of paths) {
      const png = await readFile(p), image = skinHeight(png) === 64 ? pixels(png) : null
      await skins.add(parse(p).name.replace(/[_-]+/g, ' '), png, !!image && readSkin(image).slim)
    }
    return paths.length
  },
  browseSkins: o => community.browse({ query: String(o.query), sort: o.sort === 'recent' ? 'recent' : 'popular', after: o.after, players: o.players === true }),
  async keepSkin({ texture, name, slim }) {
    const known = (await skins.list()).find(s => s.texture === texture)
    return known ?? skins.add(String(name ?? fr`Sans nom`), await community.texture(texture), slim === true, texture)
  },
  updateSkin: (id, p) => skins.update(id, p),
  removeSkin: id => skins.remove(id),
  async wearSkin(id) {
    if (!account) throw new Error('Connecte ton compte Microsoft pour changer de skin')
    const s = await skins.get(id)
    await saveAccount(await auth.refresh(CLIENT_ID, account))
    await wearSkin(account.token, await readFile(skins.path(id)), s.slim)
  },
  async exportSkin(id, where) {
    const s = await skins.get(id), file = `${s.name.replace(/[^\p{L}\p{N} ]+/gu, '').trim() || 'skin'} ${id.slice(0, 4)}.png`
    await copyFile(skins.path(id), join(app.getPath('downloads'), file))
    if (where === 'web') await shell.openExternal('https://www.minecraft.net/msaprofile')
    else await openOfficial()
    return file
  },
  async createProject(o) { const { id } = await projects.create(o); push(); return id },
  async addToProject(id, paths) {
    if (incoming && paths?.includes(incoming)) { incoming = undefined; push() }
    if (!paths) {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Mods', extensions: id ? ['jar'] : ['jar', 'basalt'] }] })
      if (r.canceled) return null
      paths = r.filePaths
    }
    const shared = paths.filter(p => /\.basalt$/i.test(p)), jars = paths.filter(p => !shared.includes(p))
    let last: Received | null = null
    try {
      for (const path of shared) {
        const card = await readInvite(path)
        if (card) { last = await acceptCard(path, card) ?? last; continue }
        const { name, versions: { length: n } } = await projects.peek(path)
        const r = await dialog.showMessageBox(win!, {
          type: 'question', buttons: [fr`Annuler`, fr`Ajouter le projet`], defaultId: 1, cancelId: 0,
          message: fr`Ajouter « ${name} » à tes mods ?`, detail: `${n > 1 ? fr`Ce projet contient ${n} versions.` : fr`Ce projet contient 1 version.`} ${fr`Un mod est un programme : accepte seulement ceux des personnes en qui tu as confiance.`}`,
        })
        if (r.response === 1) last = await projects.receive(path)
      }
      if (jars.length || !shared.length) last = await projects.add(jars, id)
      return last
    } finally { push() }
  },
  async shareProject(id, versions) {
    const { name } = await projects.get(id)
    const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), `${name.replace(/[\\/:*?"<>|]/g, '-')}.basalt`), filters: [{ name: fr`Projet Basalt`, extensions: ['basalt'] }] })
    if (r.canceled || !r.filePath) return false
    await projects.share(id, versions, r.filePath)
    shell.showItemInFolder(r.filePath)
    return true
  },
  async invite(id, serverId) {
    const inst = await instances.get(id), server = await inviteServer(serverId)
    const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), `${inst.name.replace(/[\\/:*?"<>|]/g, '-')}.basalt`), filters: [{ name: fr`Invitation Basalt`, extensions: ['basalt'] }] })
    if (r.canceled || !r.filePath) return false
    await task(`Invitation pour ${inst.name}`, id, async () => writeInvite({ modrinth, instances, id, out: r.filePath, server, loaderVersion: inst.loader === 'vanilla' ? undefined : inst.loaderVersion ?? await latestLoader(root, inst.loader, inst.mcVersion) }))
    shell.showItemInFolder(r.filePath)
    return true
  },
  sessions: () => sessions.list(),
  backupAll: () => backupNow(),
  async chooseBackupDir() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.backupDir })
    if (r.canceled) return
    await api.saveSettings({ backupDir: r.filePaths[0] })
  },
  async linkProject(id, repo) {
    try { return await task('Lecture du dépôt GitHub', undefined, step => projects.link(repo, id, githubKey, step('Téléchargement'))) }
    // La fenêtre qui demande le dépôt montre déjà l'erreur.
    finally { for (const t of [...tasks.values()]) if (t.status === 'error' && t.title === 'Lecture du dépôt GitHub') tasks.delete(t.id); push() }
  },
  async unlinkProject(id) { await projects.unlink(id); push() },
  async checkProject(id) { try { return await projects.follow(id, githubKey) } finally { push() } },
  async setGithubKey(raw) {
    const key = String(raw).trim()
    if (key) await checkToken(key)
    githubKey = key
    if (!key) await rm(githubFile, { force: true })
    else if (safeStorage.isEncryptionAvailable()) { await mkdir(root, { recursive: true }); await writeFile(githubFile, safeStorage.encryptString(key)) }
    push()
  },
  async setModrinthKey(raw) {
    const key = String(raw).trim()
    if (key) await checkModrinthKey(key)
    modrinthKey = key
    if (!key) await rm(modrinthFile, { force: true })
    else if (safeStorage.isEncryptionAvailable()) { await mkdir(root, { recursive: true }); await writeFile(modrinthFile, safeStorage.encryptString(key)) }
    push()
  },
  publishInfo: () => publishInfo(modrinthKey),
  async pageHints(id) {
    const { versions: [v] } = await projects.get(id), meta = v && await modMeta(projects.jar(id, v.id)).catch(() => null)
    return { side: meta?.side ?? 'both', license: meta?.license ?? '' }
  },
  createPage: (id, o) => lock(`publish:${id}`, async () => {
    const page = await createPage(modrinthKey, o, await readFile(projects.iconPath(id)).catch(() => undefined))
    await projects.paged(id, page, o.side)
    push()
    return page
  }),
  publishVersion: (id, o) => lock(`publish:${id}`, async () => {
    const p = await projects.get(id), v = p.versions.find(v => v.id === o.versionId)
    if (!v) throw new Error('Version inconnue')
    const title = `Publication de ${p.name}`
    try {
      return await task(title, undefined, async step => {
        step('Envoi à Modrinth')(0, 0)
        const jar = projects.jar(id, v.id), { side } = await modMeta(jar)
        const { page, url } = await publishVersion(modrinthKey, { jar, file: v.file, title: p.name, number: v.number, loaders: v.loaders, needs: [...new Set(v.needs.flatMap(n => LIBRARIES[n] ?? []))], side: p.side ?? side, page: o.page, changelog: o.changelog, channel: o.channel, minecraft: o.minecraft })
        await projects.published(id, v.id, page, url)
        return url
      })
    } finally { for (const t of [...tasks.values()]) if (t.status === 'error' && t.title === title) tasks.delete(t.id); push() }
  }),
  async updateProject(id, o) { await projects.update(id, o); push() },
  async chooseProjectIcon(id) {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }] })
    if (r.canceled) return
    await projects.setIcon(id, await readFile(r.filePaths[0]))
    push()
  },
  async removeProject(id) { await projects.remove(id); push() },
  async removeProjectVersion(id, versionId) { await projects.removeVersion(id, versionId); push() },
  servers: () => servers.list(),
  async createHost(o) {
    if (o.eula !== true) throw new Error('Accepte le contrat de Minecraft pour créer un serveur')
    const loader = (['fabric', 'forge', 'neoforge', 'quilt'] as const).find(l => l === o.loader) ?? (o.loader === 'paper' ? 'paper' : 'vanilla')
    if (!(await mojang.versions()).some(v => v.id === o.mcVersion)) throw new Error(`La version ${o.mcVersion} de Minecraft n'existe pas`)
    const inst = await task(`Création de ${String(o.name).trim() || 'ton serveur'}`, undefined, step => hosting.create({
      name: String(o.name), mcVersion: o.mcVersion, loader, loaderVersion: loader !== 'vanilla' && o.loaderVersion ? String(o.loaderVersion) : undefined, memoryMb: memory(o.memoryMb),
      from: o.from, world: o.world, seed: o.seed?.trim().slice(0, 100), props: Object.fromEntries(Object.entries(o.props).map(([k, v]) => [k, String(v)])), op: account ? { name: account.name, uuid: account.uuid } : undefined, step,
    }))
    await instances.update(inst.id, i => { i.autoBackup = true; i.host!.restart = true; i.host!.backupEvery = 30 })
    push()
    return (await hosting.list()).find(h => h.id === inst.id)!
  },
  async startHost(id) {
    still()
    if (!isHost(id)) throw new Error('Serveur inconnu')
    await openHost(id)
  },
  stopHost: (id, force) => hosting.stop(id, force === true),
  async restartHost(id) { await hosting.stop(id); await api.startHost(id) },
  async deleteHost(id) {
    idle(id)
    if (!isHost(id)) throw new Error('Serveur inconnu')
    const inst = await instances.get(id)
    const r = await dialog.showMessageBox(win!, {
      type: 'warning', buttons: [fr`Garder`, fr`Supprimer le serveur`], defaultId: 0, cancelId: 0,
      message: fr`Supprimer « ${inst.name} » ?`, detail: fr`Son monde, ses mods et ses sauvegardes seront effacés définitivement.`,
    })
    if (r.response !== 1) return false
    idle(id)
    await instances.remove(id)
    crashes.delete(id)
    push()
    return true
  },
  async hostCommand(id, text) { hosting.command(id, String(text)) },
  hostProps: id => hosting.props(id),
  saveHostProps: (id, patch) => hosting.saveProps(id, patch),
  async updateHost(id, p) { await hosting.setHost(id, p); push() },
  hostRules: id => hosting.rules(id),
  async setHostRule(id, rule, value) { await hosting.setRule(id, String(rule), String(value)); push() },
  async startSearch(id, auto) {
    idle(id)
    // Un serveur s'essaie toujours tout seul, dans un monde jetable.
    const alone = auto === true || isHost(id), inst = await instances.get(id)
    if (!alone) await task(`Sauvegarde de ${inst.name}`, id, step => saves.autoBackup(id, step('Sauvegarde des mondes')))
    await searches.start(id, alone)
    crashes.delete(id)
    push()
  },
  async answerSearch(id, bad) { if (running.has(id)) throw new Error("Ferme d'abord le jeu"); crashes.delete(id); searches.answer(id, bad === true); push() },
  stopSearch: id => searches.stop(id),
  hostPlayers: id => hosting.people(id),
  hostPlayer: (id, action, name, reason) => hosting.player(id, action, String(name).trim(), reason && String(reason)),
  hostMemory: id => hosting.memory(id),
  async saveServer(o) {
    const before = (await servers.list()).find(s => s.id === o.id), s = await servers.save(o)
    // Une adresse ou un seuil changé : on repart de zéro.
    if (before?.address !== s.address || before?.alertPlayers !== s.alertPlayers) watched.delete(s.id)
    // Montre tout de suite à quoi ressemble une alerte ; Mac demande l'autorisation à la première.
    if ((s.alertOpen && !before?.alertOpen) || (s.alertPlayers && !before?.alertPlayers)) alert(fr`Alertes activées pour ${s.name}`, fr`Basalt te préviendra tant qu'il est ouvert.`)
    return s
  },
  removeServer: id => servers.remove(id),
  pingServer: address => pingServer(String(address)),
  takeServers: async () => servers.take((await instances.list()).map(i => ({ id: i.id, dir: instances.gameDir(i.id) }))),
  storage: () => storage(root, instances),
  async clean() {
    if (running.size) throw new Error("Ferme d'abord le jeu")
    if (hosting.running()) throw new Error("Arrête d'abord le serveur")
    if ([...tasks.values()].some(t => t.status === 'running')) throw new Error('Attends la fin des téléchargements en cours')
    return task('Nettoyage', undefined, () => clean(root, instances))
  },
  async report(id) {
    const all = await instances.list(), inst = id ? await instances.get(id) : undefined
    const read = (p: string) => readFile(p, 'utf8').then(s => s.trim(), () => '')
    const part = (title: string, text: string) => text ? `\n## ${title}\n\n\`\`\`\n${text}\n\`\`\`\n` : ''
    const text = `- Basalt ${app.getVersion()}, ${process.platform} ${process.arch}, ${release()}, ${Math.round(totalMemoryMb / 1024)} Go\n- Instances : ${all.length}\n`
      + (inst ? `- Minecraft ${inst.mcVersion}, ${inst.loader} ${inst.loaderVersion ?? ''}, ${inst.memoryMb} Mo\n${inst.pack ? `- Modpack ${inst.pack.title} ${inst.pack.versionName}\n` : ''}` : '')
      + part('Démarrage', await read(startLog))
      + part('Erreurs', errors.join('\n'))
      + (inst ? part('Contenu', inst.content.map(c => `${c.enabled ? '+' : '-'} ${c.file}`).join('\n')) + part('Plantage', crashes.has(inst.id) ? [crashes.get(inst.id)!.title, ...crashes.get(inst.id)!.details].join('\n') : '') + part('Journal', (logs.get(inst.id) ?? []).slice(-300).join('\n')) : '')
    return redact(text, account ? [account.name, account.uuid] : [])
  },
  async applyUpdates(id, updates) {
    idle(id)
    await task('Mise à jour du contenu', id, step => lock(`install:${id}`, async () => {
      if (settings.backupOnUpdate) await saves.autoBackup(id, step('Sauvegarde des mondes'))
      const plans = await Promise.all([modrinth.plan(updates.filter(u => !isCurse(u.versionId) && !isOwn(u.versionId))), projects.plan(id, updates.filter(u => isOwn(u.versionId))), curse.plan(updates.filter(u => isCurse(u.versionId)))])
      await modrinth.applyUpdates(id, plans.flat(), step('Téléchargement'))
    }))
  },
  async undoUpdate(id) {
    idle(id)
    try { return await lock(`install:${id}`, () => instances.undo(id)) } finally { push() }
  },
  async ignoreMissing(id, file) { await instances.update(id, i => { i.missing = i.missing?.filter(m => m.file !== file) }); push() },
  async setCurseforgeKey(raw) {
    const key = String(raw).trim()
    if (key && !/^[\x21-\x7e]{20,200}$/.test(key)) throw new Error("Cette clé n'a pas la bonne forme")
    if (key) await curse.check(key)
    curseKey = key
    if (!key) await rm(curseFile, { force: true })
    else if (safeStorage.isEncryptionAvailable()) { await mkdir(root, { recursive: true }); await writeFile(curseFile, safeStorage.encryptString(key)) }
    push()
  },
  project: p => isCurse(p) ? curse.details(p) : modrinth.details(p),
  projectVersions: (p, kind, mc, loader) => isOwn(p) ? projects.versions(p, mc, loader) : (isCurse(p) ? curse : modrinth).versions(p, kind, mc, loader),
  async dismissCrash(id) { crashes.delete(id); push() },
  async play(id, demo, world, server) {
    still()
    if (running.has(id)) throw new Error('Cette instance est déjà lancée')
    if (isHost(id)) throw new Error('Instance inconnue')
    if (searches.busy(id, true)) throw new Error(SEARCHING)
    if (!demo && !account) throw new Error('Connecte ton compte Microsoft pour jouer')
    running.set(id, null)
    crashes.delete(id)
    stopped.delete(id)
    try {
      const inst = await instances.get(id)
      logs.set(id, [])
      const child = await launchTask(`Lancement de ${inst.name}`, id, async (step, signal) => {
        let session = null
        if (!demo) {
          await saveAccount(await auth.refresh(CLIENT_ID, account!))
          session = account
        }
        // La connexion va toujours au bout : coupée au mauvais moment, elle obligerait à se reconnecter.
        return cancellable(signal, async () => {
          checkStop()
          if (inst.autoBackup) await saves.autoBackup(id, step('Sauvegarde des mondes'))
          if (settings.copyOptions === 'all') await options.give(id).catch(e => note(`réglages non repris : ${(e as Error).message}`))
          const child = await launch({
            inst: server ? { ...inst, server } : inst, root, gameDir: instances.gameDir(id), mojang, session, world, step, onLog: l => addLog(id, l),
            onLoader: v => instances.update(id, i => { i.loaderVersion = v }),
          })
          if (signal.aborted) { child.kill('SIGKILL'); throw new Cancelled() }
          return child
        })
      })
      if (!child) { running.delete(id); return }
      const start = Date.now()
      running.set(id, child)
      since.set(id, start)
      child.once('close', async code => {
        running.delete(id)
        stopping.delete(id)
        since.delete(id)
        if (settings.copyOptions === 'all') await options.remember(id).catch(() => {})
        addLog(id, [fr`Jeu fermé (code ${code ?? fr`arrêt forcé`})`])
        if (code && !stopped.has(id)) await instances.get(id).then(i => diagnose(instances, i, logs.get(id) ?? [])).then(d => crashes.set(id, d), e => note(`plantage non analysé : ${e}`))
        await skipRuns(id).catch(() => {})
        if (!running.size && (hiddenByGame || win?.isVisible())) await wake()
        if (hiddenByGame && !running.size) { hiddenByGame = false; win?.show() }
        await instances.update(id, i => { i.playSeconds += Math.round((Date.now() - start) / 1000) }).catch(() => {})
        push()
        if (!running.size && !hosting.running() && win && !win.isVisible()) app.quit()
      })
      await instances.update(id, i => { i.lastPlayed = start })
      if (settings.hideOnLaunch) { hiddenByGame = true; win?.hide() }
    } catch (e) { if (!running.get(id)) running.delete(id); throw e } finally { push() }
  },
  async playOfficial(id, server) {
    if (searches.busy(id, true)) throw new Error(SEARCHING)
    if (running.has(id) || launching.has(id)) throw new Error("Ferme d'abord le jeu")
    const inst = await instances.get(id)
    const ready = await launchTask(`Préparation de ${inst.name}`, id, (step, signal) => cancellable(signal, () => lock(`official:${root}`, async () => {
      if (inst.autoBackup) await saves.autoBackup(id, step('Sauvegarde des mondes'))
      if (settings.copyOptions === 'all') await options.give(id).catch(e => note(`réglages non repris : ${(e as Error).message}`))
      if (server) await listServer(id, server)
      const version = await addToOfficial({ inst, root, gameDir: instances.gameDir(id), mojang, step })
      await instances.update(id, i => { i.loaderVersion = version; i.lastPlayed = Date.now(); i.official ??= { since: Date.now(), seen: {} } })
      crashes.delete(id)
      await skipRuns(id)
      return true
    })))
    push()
    if (!ready) return false
    await openOfficial()
    return true
  },
  async rustInfo(id) {
    const found = !!await rust.find(), account = found ? await rust.account() : null
    const copied = account ? await rust.copies(id) : []
    return { found, account, worlds: (await saves.list(id)).worlds.map(w => ({ folder: w.folder, name: w.name, copied: copied.includes(w.folder) })), mods: found ? await rust.files(id) : [] }
  },
  rustMods: id => lock(`rust:${id}`, async () => { const inst = await instances.get(id); return task('Lecture de tes mods', undefined, step => rust.mods(id, inst.content, step("Ce qu'ils donnent en Rust"))) }),
  convertMods: (id, projectIds) => lock(`rust:${id}`, async () => {
    if (rusty.has(id) || launching.has(id)) throw new Error("Ferme d'abord le jeu")
    const inst = await instances.get(id), mods = inst.content.flatMap(c => c.kind === 'mod' && c.projectId && projectIds.includes(c.projectId) ? [{ projectId: c.projectId, title: c.title }] : [])
    return task('Conversion de tes mods', undefined, step => rust.convert({ id, name: inst.name, mods, step: l => step(l)(0, 0), progress: step('Conversion pour le jeu en Rust') }))
  }),
  installRust: () => lock('horizon', async () => { if (!await rust.find()) await task("Installation d'Horizon", undefined, step => installHorizon(step)) }),
  async chooseRust() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], defaultPath: process.platform === 'darwin' ? '/Applications' : undefined, filters: process.platform === 'linux' ? [] : [{ name: 'Horizon', extensions: [process.platform === 'darwin' ? 'app' : 'exe'] }] })
    if (r.canceled) return false
    await rust.choose(r.filePaths[0])
    return true
  },
  async readRustMod(path) {
    if (!path) {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: fr`Mod pour Horizon`, extensions: ['hmod'] }] })
      if (r.canceled) return null
      path = r.filePaths[0]
    }
    return { path, mod: await readHmod(path) }
  },
  addRustMod: (id, path) => lock(`rust:${id}`, async () => {
    if (rusty.has(id) || launching.has(id)) throw new Error("Ferme d'abord le jeu")
    return rust.addFile({ id, name: (await instances.get(id)).name, path })
  }),
  removeRustMod: (id, modId) => lock(`rust:${id}`, async () => {
    if (rusty.has(id) || launching.has(id)) throw new Error("Ferme d'abord le jeu")
    await rust.removeFile(id, modId)
  }),
  openRust: () => rust.open(),
  async playRust(id, world, fresh) {
    still()
    if (running.has(id) || launching.has(id)) throw new Error('Cette instance est déjà lancée')
    if (isHost(id)) throw new Error('Instance inconnue')
    if (searches.busy(id)) throw new Error(SEARCHING)
    running.set(id, null)
    crashes.delete(id)
    stopped.delete(id)
    try {
      const inst = await instances.get(id)
      logs.set(id, [])
      const child = await launchTask(`Lancement de ${inst.name} en Rust`, id, (step, signal) => cancellable(signal, () =>
        rust.play({ id, name: inst.name, gameDir: instances.gameDir(id), world, fresh, step: l => step(l)(0, 0) })))
      if (!child) return void running.delete(id)
      rusty.add(id)
      running.set(id, child)
      const read = (d: string) => addLog(id, d.split(/\r?\n/).filter(l => l.trim()))
      for (const s of [child.stdout!, child.stderr!]) s.setEncoding('utf8').on('data', read)
      child.once('close', async code => {
        running.delete(id)
        rusty.delete(id)
        stopping.delete(id)
        if (code && !stopped.has(id)) crashes.set(id, { vague: true, title: "Le jeu en Rust s'est fermé à cause d'une erreur", details: ["C'est encore expérimental. Ton monde d'origine n'a pas bougé : tu peux y jouer normalement.", ...(logs.get(id) ?? []).slice(-1)] })
        addLog(id, [fr`Jeu fermé (code ${code ?? fr`arrêt forcé`})`])
        if (!running.size && (hiddenByGame || win?.isVisible())) await wake()
        if (hiddenByGame && !running.size) { hiddenByGame = false; win?.show() }
        push()
        if (!running.size && !hosting.running() && win && !win.isVisible()) app.quit()
      })
      if (settings.hideOnLaunch) { hiddenByGame = true; win?.hide() }
    } catch (e) { if (!running.get(id)) running.delete(id); throw e } finally { push() }
  },
  async stop(id) {
    // Pendant la recherche d'un mod en cause, c'est elle qui ouvre et ferme le jeu.
    if (searches.busy(id)) throw new Error(SEARCHING)
    const child = running.get(id), prep = launching.get(id)
    if (!child && !prep) return
    stopped.add(id)
    stopping.add(id)
    push()
    prep?.abort()
    if (!child) return
    // Le jeu en Rust a le temps d'enregistrer : on ne le force jamais.
    if (rusty.has(id)) {
      killTree(child)
      setTimeout(() => { if (running.get(id) === child) { stopping.delete(id); push() } }, 15_000)
      return
    }
    child.kill()
    setTimeout(() => {
      if (running.get(id) !== child) return
      // Bloqué avant le menu : aucun monde n'est ouvert, on peut forcer. Sinon, le jeu enregistre peut-être encore.
      if (!(logs.get(id) ?? []).some(l => GAME_READY.test(l))) return void child.kill('SIGKILL')
      stopping.delete(id)
      push()
    }, 8000)
  },
  async logs(id) { return logs.get(id) ?? [] },
  search: q => q.source === 'curseforge' ? curse.search(q) : modrinth.search(q),
  async installProject(instanceId, projectId, kind, versionId) {
    idle(instanceId)
    const inst = await instances.get(instanceId)
    return task(`Ajout dans ${inst.name}`, instanceId, step => lock(`install:${instanceId}`, () => installOne(instanceId, projectId, kind, step, versionId)))
  },
  installModpack: (projectId, versionId) => task('Installation du modpack', undefined, step => (isCurse(projectId) ? curse : modrinth).installPack(projectId, settings.defaultMemoryMb, step, versionId)),
  async importMrpack() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: fr`Modpack Modrinth ou CurseForge`, extensions: ['mrpack', 'zip'] }] })
    if (r.canceled) return null
    return importPack(r.filePaths[0])
  },
  findForeign: async () => listForeign(await scanLaunchers(join(root, 'tmp'))),
  async findForeignIn() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'showHiddenFiles'] })
    if (r.canceled) return []
    const found = listForeign(await scanFolder(r.filePaths[0], join(root, 'tmp')))
    if (!found.length) throw new Error("Aucune instance reconnue ici. Choisis le dossier d'une instance, ou celui qui les contient toutes.")
    return found
  },
  async importForeign(key) {
    const from = foreign.get(key)
    if (!from) throw new Error('Instance introuvable')
    return task(`Import de ${from.name}`, undefined, async step => {
      const known = (await mojang.versions()).map(v => v.id)
      const inst = await importForeign({ from, root, instances, modrinth, memoryMb: settings.defaultMemoryMb, known, step })
      if (from.memoryMb) await instances.update(inst.id, i => { i.memoryMb = memory(from.memoryMb) })
      if (from.iconPath) await setIcon(inst.id, from.iconPath).catch(() => {})
      return instances.get(inst.id)
    })
  },
  async toggleContent(id, kind, file, enabled) { idle(id); await instances.toggle(id, kind, file, enabled); push() },
  async removeContent(id, kind, file) { idle(id); await instances.removeContent(id, kind, file); push() },
  async saveSettings(s) {
    const before = lang, was = settings.copyOptions
    settings = cleanSettings({ ...settings, ...s })
    applyTheme()
    applyLang()
    await writeJson(settingsFile, settings)
    if (settings.copyOptions === 'all' && was !== 'all') await options.start().catch(() => {})
    if (lang !== before) void load()
    push()
  },
  transferable: () => transferable(root, instances),
  async exportAll(ids, backups) {
    still()
    const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('downloads'), `Basalt ${new Date().toLocaleDateString('sv')}.zip`), filters: [{ name: fr`Export de Basalt`, extensions: ['zip'] }] })
    if (r.canceled || !r.filePath) return false
    await sessions.list().catch(() => {})
    await move('Export de Basalt', step => exportAll({ root, instances, ids, backups, out: r.filePath, version: app.getVersion(), platform: process.platform, progress: inMo(step('Copie en Mo :')) }))
    shell.showItemInFolder(r.filePath)
    return true
  },
  async openTransfer() {
    still()
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: fr`Export de Basalt`, extensions: ['zip'] }] })
    if (r.canceled) return null
    const card = await peekTransfer(r.filePaths[0], root)
    transfer = r.filePaths[0]
    return card
  },
  async importAll(ids, backups) {
    if (!transfer) throw new Error('Choisis le fichier à importer')
    const { count, settings: theirs } = await move('Import de Basalt', step => importAll({ root, instances, path: transfer, ids, backups, windows: process.platform === 'win32', memoryMb: totalMemoryMb, progress: inMo(step('Copie en Mo :')) }))
    transfer = ''
    if (theirs) await api.saveSettings({ ...theirs, guided: true, seen: app.getVersion(), backupDir: undefined })
    push()
    return count
  },
  async takeFormer() {
    if (!former || !await leftBehind(former, root)) throw new Error("Il n'y a rien à reprendre")
    const theirs = await task("Reprise de l'autre version de Basalt", undefined, step => takeOver(former, root, step('Copie des instances et des mondes')))
    await api.saveSettings({ ...theirs, seen: app.getVersion() })
  },
  async login() {
    if (!CLIENT_ID) throw new Error("La connexion Microsoft n'est pas encore activée dans cette version")
    loginAbort?.abort()
    const abort = loginAbort = new AbortController()
    await saveAccount(await auth.login(CLIENT_ID, url => { loginUrl = url; void shell.openExternal(url) }, abort.signal))
    win?.show()
    win?.focus()
    return { name: account!.name, uuid: account!.uuid }
  },
  async reopenLogin() { if (loginUrl) await shell.openExternal(loginUrl) },
  async cancelLogin() { loginAbort?.abort() },
  logout: () => saveAccount(null),
  async openExternal(url) {
    const u = new URL(url)
    if (u.protocol !== 'https:') throw new Error('Lien refusé')
    await shell.openExternal(u.href)
  },
  async dismissTask(id) { tasks.delete(id); push() },
}

/** L'interface lit sa langue dans son adresse. */
const load = (more: Record<string, string> = {}) => win?.loadFile(join(__dirname, '../ui/index.html'), { query: { lang, ...more } }).catch(() => {})

/** Vrai quand la fenêtre montre la petite page de pause au lieu de l'interface. */
let asleep = false, unused = 0
const REST_CHECK = 15_000
/** Un jeu tourne et personne ne regarde Basalt depuis une minute : la mémoire de l'interface va au jeu. */
async function rest() {
  const idleNow = () => !asleep && settings.rest && running.size > 0 && !!win && !win.isDestroyed() && !win.isFocused() && ![...tasks.values()].some(t => t.status === 'running')
  if (!idleNow()) { unused = 0; return }
  if (++unused < 4) return
  // Une fenêtre ouverte ou un texte en cours d'écriture seraient perdus.
  const busy = await win!.webContents.executeJavaScript(`!!document.querySelector('dialog[open]') || [...document.querySelectorAll('[data-typed]')].some(i => i.value)`).catch(() => true)
  if (busy || !idleNow()) return
  asleep = true; unused = 0
  note('interface en pause')
  applyTheme()
  // Une autre adresse que celle de l'interface : le moteur change de processus et rend la mémoire de l'ancien.
  await win!.loadURL(`basalt://app/pause#${lang}`).catch(() => {})
}
/** Rouvre l'interface, à la page où elle était. */
async function wake(page = '') {
  if (!asleep) return
  asleep = false
  note('interface rouverte')
  applyTheme()
  await load({ woken: '1', page })
}
const applyLang = () => setLang(settings.language === 'system' ? app.getLocale() : settings.language)

let leaving = false, stoppedAll = false
/** Un serveur ouvert s'arrête avec Basalt : on prévient, puis on enregistre le monde avant de partir. */
async function leave() {
  if (leaving) return
  leaving = true
  const n = await hosting.players()
  const r = await dialog.showMessageBox(win!, {
    type: 'question', buttons: [fr`Laisser ouvert`, fr`Arrêter et quitter`], defaultId: 0, cancelId: 0, message: fr`Ton serveur est encore ouvert`,
    detail: `${n > 1 ? fr`${n} joueurs y jouent en ce moment.` : n ? fr`1 joueur y joue en ce moment.` : fr`Personne n'y joue en ce moment.`} ${fr`Il s'arrête quand Basalt se ferme. Tu peux aussi réduire la fenêtre et le laisser tourner.`}`,
  })
  leaving = false
  if (r.response === 1) app.quit()
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 940, minHeight: 620, show: false, backgroundColor: colors().color, title: 'Basalt',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: lights() }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: overlay() }),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  const shown = win
  const show = (why: string) => { if (!shown.isDestroyed() && !shown.isVisible()) { shown.show(); note(`fenêtre affichée (${why})`) } }
  win.once('ready-to-show', () => { clearTimeout(late); show('prête') })
  win.webContents.on('did-finish-load', () => shown.webContents.setZoomFactor(settings.zoom))
  // Si l'interface tarde ou échoue, on montre quand même la fenêtre.
  const late = setTimeout(() => show('sans attendre'), 5000)
  win.webContents.on('did-fail-load', (_e, code, text) => note(`interface non chargée : ${code} ${text}`))
  win.webContents.on('render-process-gone', (_e, d) => note(`interface arrêtée : ${d.reason} ${d.exitCode}`))
  win.on('enter-full-screen', push)
  win.on('leave-full-screen', push)
  win.on('focus', () => { void wake() })
  win.on('unresponsive', () => note('interface figée'))
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  // Tant qu'un jeu tourne, on se cache au lieu de quitter pour ne pas perdre son suivi.
  win.on('close', e => {
    if (quitting) return
    if (hosting.running()) { e.preventDefault(); void leave() }
    else if (running.size) { e.preventDefault(); win!.hide() }
  })
  void load()
}

protocol.registerSchemesAsPrivileged([{ scheme: 'basalt', privileges: { standard: true, secure: true } }])
const THUMB = 640
let drawing: Promise<unknown> = Promise.resolve()
/** Capture en petit, gardée à côté de l'instance. Une à la fois, pour que Basalt reste fluide. */
async function thumbnail(id: string, file: string): Promise<{ data: Buffer; type: string }> {
  const path = instances.child(id, 'screenshots', file), { mtimeMs } = await stat(path), small = join(instances.path(id), 'thumbs', `${file}.${Math.round(mtimeMs)}.jpg`)
  const ready = await readFile(small).catch(() => null)
  if (ready) return { data: ready, type: 'image/jpeg' }
  const made = drawing.then(async () => {
    await new Promise(r => setImmediate(r))
    const data = await readFile(path), image = nativeImage.createFromBuffer(data)
    if (image.isEmpty() || image.getSize().width <= THUMB) return { data, type: 'image/png' }
    const jpg = image.resize({ width: THUMB, quality: 'good' }).toJPEG(82)
    await mkdir(join(instances.path(id), 'thumbs'), { recursive: true }).then(() => writeFile(small, jpg)).catch(() => {})
    return { data: jpg, type: 'image/jpeg' }
  })
  drawing = made.catch(() => {})
  return made
}
/** Images locales montrées par l'interface : icônes d'instance et captures, rien d'autre. */
async function localImage(url: string): Promise<Response> {
  try {
    const [, type, id, file] = new URL(url).pathname.split('/').map(decodeURIComponent)
    const path = type === 'icon' || type === 'art' ? join(instances.path(id), `${type}.png`) : type === 'skin' ? skins.path(id) : type === 'project' ? projects.iconPath(id) : type === 'shot' && /\.png$/i.test(file) ? instances.child(id, 'screenshots', file) : null
    if (type === 'pause') return new Response(await readFile(join(__dirname, '../ui/sleep.html'), 'utf8'), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    if (type === 'thumb' && /\.png$/i.test(file)) { const t = await thumbnail(id, file); return new Response(new Uint8Array(t.data), { headers: { 'Content-Type': t.type } }) }
    const image = path ? await readFile(path) : type === 'community' ? await community.texture(id) : null
    if (image) return new Response(new Uint8Array(image), { headers: { 'Content-Type': 'image/png' } })
  } catch { /* introuvable */ }
  return new Response(null, { status: 404 })
}

const first = app.requestSingleInstanceLock()
if (!first) { note('Basalt est déjà ouvert : cette copie se ferme'); app.quit() }
else {
  try { mkdirSync(app.getPath('userData'), { recursive: true }); writeFileSync(startLog, '') } catch { /* sans journal */ }
  note(`Basalt ${app.getVersion()} ${process.platform} ${process.arch}${app.runningUnderARM64Translation ? ' (Rosetta)' : ''}, système ${release()}`)
  process.on('uncaughtException', e => { note(`erreur : ${e.stack ?? e}`); dialog.showErrorBox(fr`Basalt a rencontré une erreur`, String(e.message ?? e)) })
  process.on('unhandledRejection', e => note(`erreur : ${(e as Error)?.stack ?? e}`))
  app.on('child-process-gone', (_e, d) => note(`processus ${d.type} arrêté : ${d.reason} ${d.exitCode}`))
  // Double-clic sur un projet partagé : Windows le donne au démarrage, Mac par un événement.
  incoming = sharedFile(process.argv)
  app.on('open-file', (e, path) => { e.preventDefault(); incoming = sharedFile([path]); if (win) { void wake(); win.show(); push() } })
  app.on('second-instance', (_e, argv) => { incoming = sharedFile(argv) ?? incoming; void wake(); win?.show(); win?.focus(); push() })
  // Mac : un clic sur l'icône du Dock ramène la fenêtre cachée.
  app.on('activate', () => { if (win && !win.isDestroyed()) win.show() })
  app.on('before-quit', e => {
    quitting = true
    if (stoppedAll || !hosting.running()) return
    e.preventDefault()
    void hosting.stopAll().finally(() => { stoppedAll = true; app.quit() })
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(async () => {
    note('système prêt')
    setFetch((u, i) => new Headers(i?.headers).has('Authorization') && /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/assets\//.test(u) ? keyFetch(u, i!) : net.fetch(u, i))
    // Les versions 0.2 gardaient chaque téléchargement en double dans ce cache.
    void session.defaultSession.getCacheSize().then(n => { if (n > 300 * 1024 ** 2) return session.defaultSession.clearCache() }).catch(() => {})
    try { settings = cleanSettings(JSON.parse(await readFile(settingsFile, 'utf8'))) } catch {
      // Premier lancement : rien n'est « nouveau » pour ce joueur.
      if (!(await instances.list()).length) { settings.seen = app.getVersion(); await writeJson(settingsFile, settings).catch(() => {}) }
    }
    try { account = JSON.parse(safeStorage.decryptString(await readFile(accountFile))) } catch { /* pas de compte */ }
    try { githubKey = safeStorage.decryptString(await readFile(githubFile)) } catch { /* pas de clé */ }
    try { modrinthKey = safeStorage.decryptString(await readFile(modrinthFile)) } catch { /* pas de clé */ }
    try { curseKey = safeStorage.decryptString(await readFile(curseFile)) } catch { /* pas de clé */ }
    protocol.handle('basalt', r => localImage(r.url))
    applyTheme()
    applyLang()
    nativeTheme.on('updated', () => { if (settings.theme === 'system') applyTheme() })
    ipcMain.handle('api', async (e, method: keyof Api, args: unknown[]) => {
      if (e.sender !== win?.webContents || !Object.hasOwn(api, method)) return { error: 'Appel refusé' }
      try { return { value: await (api[method] as (...a: unknown[]) => unknown)(...args) } }
      catch (err) { console.error(method, err); errors.push(`${new Date().toISOString()} ${method} : ${(err as Error).message}${(err as Error).cause ? ` (${((err as Error).cause as Error).message})` : ''}`); errors.splice(0, errors.length - 50); return { error: (err as Error).message } }
    })
    await searches.resume().catch(e => note(`recherches non reprises : ${(e as Error).message}`))
    note('réglages lus')
    createWindow()
    note('fenêtre créée')
    const follow = () => followOfficial().catch(e => note(`parties non lues : ${(e as Error).message}`)).finally(() => setTimeout(follow, 15_000))
    setTimeout(follow, 2000)
    const alerts = () => watchServers().catch(e => note(`serveurs non surveillés : ${(e as Error).message}`)).finally(() => setTimeout(alerts, pace(120_000)))
    setTimeout(alerts, pace(8000))
    const backups = () => backupLater().catch(e => note(`sauvegarde programmée : ${(e as Error).message}`)).finally(() => setTimeout(backups, pace(15 * 60_000)))
    setTimeout(backups, pace(60_000))
    const repos = () => followProjects().catch(e => note(`projets GitHub : ${(e as Error).message}`)).finally(() => setTimeout(repos, pace(30_000)))
    setTimeout(repos, pace(6000))
    setInterval(() => { void rest() }, pace(REST_CHECK))
    const shares = () => followShares().catch(e => note(`partages : ${(e as Error).message}`)).finally(() => setTimeout(shares, pace(20_000)))
    setTimeout(shares, pace(5000))
    if (await finishUpdate()) tasks.set('maj', { id: 'maj', title: 'Mise à jour de Basalt', step: '', done: 0, total: 0, status: 'error', error: "macOS a refusé de remplacer l'application. Télécharge la nouvelle version à la main." })
    if (app.isPackaged || process.env.BASALT_UPDATES) {
      const check = () => { api.checkApp().catch(e => note(`mise à jour non vérifiée : ${(e as Error).message}`)) }
      setTimeout(check, 3000)
      setInterval(check, 6 * 3600_000)
    }
  }).catch(e => {
    note(`erreur : ${e?.stack ?? e}`)
    dialog.showErrorBox("Basalt n'a pas pu démarrer", String(e?.message ?? e))
    app.quit()
  })
}
