import { randomBytes } from 'node:crypto'
import { constants, type Dirent } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import type { Instance, Loader } from '../shared/types'
import type { Instances } from './instances'
import { latestLoader, loaderVersions } from './loaders'
import type { Modrinth } from './modrinth'
import { exists, type Progress } from './net'
import { officialDir } from './official'

/** Instance trouvée dans un autre launcher. Basalt la lit et la copie, sans jamais y toucher. */
export interface Foreign {
  launcher: string
  name: string
  mcVersion: string
  loader: Loader
  loaderVersion?: string
  gameDir: string
  iconPath?: string
  memoryMb?: number
  playSeconds?: number
  lastPlayed?: number
  /** Pourquoi elle ne peut pas être importée. */
  problem?: string
}

const json = async <T>(path: string): Promise<T> => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as T
const num = (n: unknown) => Number.isFinite(Number(n)) && Number(n) > 0 ? Math.round(Number(n)) : undefined
const isDir = async (p: string) => !!(await exists(p))?.isDirectory()

/** Accorde le nom du loader avec ceux de Basalt. */
export function loaderOf(name: string | null | undefined, version: string | null | undefined, mc: string): Pick<Foreign, 'loader' | 'loaderVersion' | 'problem'> {
  const n = (name ?? 'vanilla').toLowerCase()
  if (n === 'vanilla' || n === '') return { loader: 'vanilla' }
  // « 1.20.1-47.2.0 » ou « 0.16.0-1.21.1 » : on ne garde que la version du loader.
  let v = version ?? ''
  if (v.startsWith(`${mc}-`)) v = v.slice(mc.length + 1)
  if (v.endsWith(`-${mc}`)) v = v.slice(0, -mc.length - 1)
  // Le tout premier NeoForge était une copie de Forge 1.20.1, et ses mods sont ceux de Forge.
  if (n === 'neoforge' && mc === '1.20.1') return { loader: 'forge' }
  if (n === 'fabric' || n === 'forge' || n === 'neoforge' || n === 'quilt') return { loader: n, loaderVersion: v || undefined }
  return { loader: 'vanilla', problem: `${n[0].toUpperCase()}${n.slice(1)} n'est pas pris en charge` }
}

/** Réglages « clé=valeur » de Prism Launcher et MultiMC. */
async function ini(path: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const line of (await readFile(path, 'utf8')).split(/\r?\n/)) {
    const m = /^([^=#;[]+)=(.*)$/.exec(line)
    if (m) out[m[1].trim()] = m[2].trim().replace(/^"(.*)"$/, '$1').replace(/\\x([0-9a-f]{1,4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\\])/g, '$1')
  }
  return out
}

async function prism(dir: string, launcher: string): Promise<Foreign | null> {
  const pack = await json<{ components: { uid: string; version?: string; cachedVersion?: string }[] }>(join(dir, 'mmc-pack.json'))
  const cfg = await ini(join(dir, 'instance.cfg')).catch(() => ({} as Record<string, string>))
  const get = (uid: string) => { const c = pack.components.find(c => c.uid === uid); return c && (c.version ?? c.cachedVersion ?? '') }
  const mcVersion = get('net.minecraft')
  if (!mcVersion) return null
  const known = [['fabric', 'net.fabricmc.fabric-loader'], ['forge', 'net.minecraftforge'], ['neoforge', 'net.neoforged'], ['quilt', 'org.quiltmc.quilt-loader'], ['liteLoader', 'com.mumfrey.liteloader']]
  const [name, uid] = known.find(([, u]) => get(u) !== undefined) ?? []
  // Le même choix que Prism quand les deux dossiers existent.
  const gameDir = await isDir(join(dir, 'minecraft')) || !await isDir(join(dir, '.minecraft')) ? join(dir, 'minecraft') : join(dir, '.minecraft')
  const icons = join(dirname(dirname(dir)), 'icons'), icon = cfg.iconKey && (await readdir(icons).catch(() => [])).find(f => f === cfg.iconKey || basename(f, extname(f)) === cfg.iconKey)
  return { launcher, name: cfg.name || basename(dir), mcVersion, ...loaderOf(name, uid && get(uid), mcVersion), gameDir, iconPath: icon ? join(icons, icon) : undefined,
    memoryMb: cfg.OverrideMemory === 'true' ? num(cfg.MaxMemAlloc) : undefined, playSeconds: num(cfg.totalTimePlayed), lastPlayed: num(cfg.lastLaunchTime) }
}

async function curseforge(dir: string): Promise<Foreign | null> {
  const d = await json<{ name?: string; gameVersion?: string; baseModLoader?: { name?: string; minecraftVersion?: string } | null; profileImagePath?: string; isMemoryOverride?: boolean; allocatedMemory?: number; lastPlayed?: string }>(join(dir, 'minecraftinstance.json'))
  const mcVersion = d.gameVersion ?? d.baseModLoader?.minecraftVersion
  if (!mcVersion) return null
  const [, name, version] = /^([a-z]+)-?(.*)$/i.exec(d.baseModLoader?.name ?? '') ?? []
  return { launcher: 'CurseForge', name: d.name || basename(dir), mcVersion, ...loaderOf(name, version, mcVersion), gameDir: dir, iconPath: d.profileImagePath || undefined,
    memoryMb: d.isMemoryOverride ? num(d.allocatedMemory) : undefined, lastPlayed: date(d.lastPlayed) }
}
/** CurseForge écrit l'an 1 pour « jamais joué ». */
const date = (s: string | null | undefined) => { const t = Date.parse(s ?? ''); return t > 1e12 ? t : undefined }

/** ATLauncher et GDLauncher appellent tous deux leur fichier « instance.json ». */
async function instanceJson(dir: string): Promise<Foreign | null> {
  const d = await json<{
    id?: string; launcher?: { name?: string; loaderVersion?: { type?: string; version?: string }; maximumMemory?: number }
    name?: string; icon?: unknown; seconds_played?: number; last_played?: string; game_configuration?: { version?: { release?: string; modloaders?: { type: string; version: string }[] }; memory?: { max_mb?: number } }
  }>(join(dir, 'instance.json'))
  if (d.id && d.launcher) return { launcher: 'ATLauncher', name: d.launcher.name || basename(dir), mcVersion: d.id, ...loaderOf(d.launcher.loaderVersion?.type, d.launcher.loaderVersion?.version, d.id),
    gameDir: dir, iconPath: join(dir, 'instance.png'), memoryMb: num(d.launcher.maximumMemory) }
  const v = d.game_configuration?.version
  if (!v?.release) return null
  const l = v.modloaders?.[0]
  return { launcher: 'GDLauncher', name: d.name || basename(dir), mcVersion: v.release, ...loaderOf(l?.type, l?.version, v.release), gameDir: join(dir, 'instance'),
    iconPath: typeof d.icon === 'string' ? join(dir, d.icon) : undefined, memoryMb: num(d.game_configuration?.memory?.max_mb), playSeconds: num(d.seconds_played), lastPlayed: date(d.last_played) }
}

/** Modrinth App garde ses instances dans une base SQLite : on en lit une copie, même si l'application est ouverte. */
async function modrinthApp(dir: string, tmp: string): Promise<Foreign[]> {
  const copy = join(tmp, randomBytes(6).toString('hex'))
  await mkdir(copy, { recursive: true })
  try {
    await copyFile(join(dir, 'app.db'), join(copy, 'app.db'), constants.COPYFILE_FICLONE)
    await copyFile(join(dir, 'app.db-wal'), join(copy, 'app.db-wal'), constants.COPYFILE_FICLONE).catch(() => {})
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(copy, 'app.db'))
    try {
      const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
      const base = (has('settings') && (db.prepare('SELECT custom_dir FROM settings').get()?.custom_dir as string | null)) || dir
      // Depuis juin 2026, « instances » remplace « profiles ».
      const rows = has('instances')
        ? db.prepare(`SELECT i.path, i.name, i.icon_path, i.last_played, i.submitted_time_played + i.recent_time_played AS played, s.game_version, s.loader, s.loader_version
            FROM instances i JOIN instance_content_sets s ON s.id = i.applied_content_set_id`).all()
        : has('profiles') ? db.prepare(`SELECT path, name, icon_path, last_played, submitted_time_played + recent_time_played AS played, game_version, mod_loader AS loader, mod_loader_version AS loader_version FROM profiles`).all() : []
      return rows.map(r => ({
        launcher: 'Modrinth App', name: String(r.name), mcVersion: String(r.game_version), ...loaderOf(r.loader as string, r.loader_version as string | null, String(r.game_version)),
        gameDir: join(base, 'profiles', String(r.path)), iconPath: r.icon_path ? resolve(base, String(r.icon_path)) : undefined,
        playSeconds: num(r.played), lastPlayed: r.last_played ? Number(r.last_played) * 1000 : undefined,
      }))
    } finally { db.close() }
  } finally { await rm(copy, { recursive: true, force: true, maxRetries: 3 }) }
}

interface OfficialProfile { name?: string; type?: string; lastVersionId?: string; gameDir?: string; lastUsed?: string }
/** Profils du launcher officiel. La version de Fabric ou de Forge se lit dans le nom de la version choisie. */
async function official(dir: string): Promise<Foreign[]> {
  const found = new Map<string, Foreign>()
  for (const file of ['launcher_profiles.json', 'launcher_profiles_microsoft_store.json']) {
    const profiles = (await json<{ profiles?: Record<string, OfficialProfile> }>(join(dir, file)).catch(() => null))?.profiles ?? {}
    for (const [key, p] of Object.entries(profiles)) {
      // Ceux-là viennent de Basalt.
      if (key.startsWith('basalt-') || !p.lastVersionId) continue
      let id = p.lastVersionId
      if (id === 'latest-release' || id === 'latest-snapshot') {
        const latest = await json<{ latest?: { release?: string; snapshot?: string } }>(join(dir, 'versions', 'version_manifest_v2.json')).catch(() => null)
        const real = id === 'latest-release' ? latest?.latest?.release : latest?.latest?.snapshot
        if (!real) continue
        id = real
      }
      if (/[\\/]/.test(id)) continue
      const v = await json<{ inheritsFrom?: string }>(join(dir, 'versions', id, `${id}.json`)).catch(() => null)
      let name = 'vanilla', version = '', mc = v?.inheritsFrom ?? id
      const m = /^fabric-loader-([^-]+)-(.+)$/.exec(id) ?? /^quilt-loader-([^-]+)-(.+)$/.exec(id)
      const f = /^([\d.]+)-forge-?(.+)$/i.exec(id), n = /^neoforge-(.+)$/.exec(id)
      if (m) { name = id.split('-')[0]; version = m[1]; mc = m[2] }
      else if (f) { name = 'forge'; mc = f[1]; version = f[2] }
      else if (n) { name = 'neoforge'; version = n[1] }
      const gameDir = p.gameDir || dir
      const title = p.name || (p.type === 'latest-release' ? 'Dernière version' : p.type === 'latest-snapshot' ? 'Dernière snapshot' : id)
      const known = loaderOf(name, version, mc)
      // Une version modifiée inconnue (OptiFine, client privé…) ne se devine pas.
      if (name === 'vanilla' && v?.inheritsFrom) known.problem = `La version ${id} n'est pas prise en charge`
      if (name === 'neoforge' && !v?.inheritsFrom) known.problem = 'Lance ce profil une fois dans le launcher officiel'
      found.set(key, { launcher: 'Launcher officiel', name: title, mcVersion: mc, ...known, gameDir, lastPlayed: date(p.lastUsed) })
    }
  }
  return [...found.values()]
}

const childDirs = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[])).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => join(dir, e.name))

async function one(dir: string, launcher?: string): Promise<Foreign | null> {
  if (await exists(join(dir, 'mmc-pack.json'))) return prism(dir, launcher ?? 'Prism Launcher')
  if (await exists(join(dir, 'minecraftinstance.json'))) return curseforge(dir)
  if (await exists(join(dir, 'instance.json'))) return instanceJson(dir)
  return null
}

/** Cherche des instances dans un dossier : une instance, un dossier d'instances ou le dossier d'un launcher. */
export async function scanFolder(dir: string, tmp: string, launcher?: string): Promise<Foreign[]> {
  const found: Foreign[] = []
  if (await exists(join(dir, 'app.db'))) found.push(...await modrinthApp(dir, tmp))
  else if (await exists(join(dir, 'launcher_profiles.json')) || await exists(join(dir, 'launcher_profiles_microsoft_store.json'))) found.push(...await official(dir))
  else {
    const self = await one(dir, launcher).catch(() => null)
    if (self) found.push(self)
    else {
      const places = [dir, join(dir, 'instances'), join(dir, 'Instances'), join(dir, 'data', 'instances')]
      // Prism Launcher et MultiMC laissent choisir l'emplacement des instances.
      for (const file of ['prismlauncher.cfg', 'polymc.cfg', 'multimc.cfg']) {
        const custom = (await ini(join(dir, file)).catch(() => null))?.InstanceDir
        if (custom) places.push(isAbsolute(custom) ? custom : join(dir, custom))
      }
      // Sur un disque qui ignore les majuscules, « instances » et « Instances » sont le même dossier.
      const real = new Set((await Promise.all(places.map(p => realpath(p).catch(() => null)))).filter(p => p !== null))
      for (const place of real) for (const d of await childDirs(place)) {
        // Une instance abîmée ne doit pas cacher les autres.
        const f = await one(d, launcher).catch(() => null)
        if (f) found.push(f)
      }
    }
  }
  const ready = await Promise.all(found.map(async f => await isDir(f.gameDir) ? f : null))
  return ready.filter(f => f !== null).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.name.localeCompare(b.name))
}

/** Emplacements habituels des launchers connus. */
export function launcherDirs(platform: NodeJS.Platform = process.platform, home = homedir(), appData = process.env.APPDATA): { launcher: string; dir: string }[] {
  const base = platform === 'darwin' ? join(home, 'Library', 'Application Support') : platform === 'win32' ? appData ?? join(home, 'AppData', 'Roaming') : join(home, '.local', 'share')
  const at = (launcher: string, ...path: string[]) => ({ launcher, dir: join(...path) })
  return [
    at('Modrinth App', base, 'ModrinthApp'), at('Modrinth App', base, 'com.modrinth.theseus'),
    at('Prism Launcher', base, 'PrismLauncher'), at('PolyMC', base, 'PolyMC'), at('MultiMC', base, 'multimc'), at('MultiMC', '/Applications', 'MultiMC.app', 'Data'),
    at('CurseForge', home, 'curseforge', 'minecraft'), at('CurseForge', home, 'Documents', 'curseforge', 'minecraft'),
    at('ATLauncher', base, '.atlauncher'), at('ATLauncher', base, 'ATLauncher'), at('GDLauncher', base, 'gdlauncher_carbon', 'data'),
    at('Launcher officiel', officialDir(platform)),
  ]
}

export async function scanLaunchers(tmp: string, dirs = launcherDirs()): Promise<Foreign[]> {
  // Un launcher illisible ne doit pas empêcher de voir les autres.
  const all = await Promise.all(dirs.map(d => scanFolder(d.dir, tmp, d.launcher).catch(e => { console.error('scan', d.dir, e); return [] })))
  return all.flat()
}

/** Fichiers des launchers eux-mêmes, et tout ce que Basalt retélécharge : rien de cela n'appartient au joueur. */
const SKIP = new Set(['versions', 'libraries', 'assets', 'bin', 'runtime', 'runtimes', 'jre', 'natives', 'webcache', 'webcache2', 'logs', 'downloads', 'cache', 'jarmods', 'disabledmods', 'staging',
  '.fabric', '.mixin.out', '.curseclient', '.ds_store', 'instance.json', 'instance.png', 'instance.cfg', 'mmc-pack.json', 'minecraftinstance.json', 'manifest.json', 'modrinth.index.json',
  'app.db', 'treatment_tags.json', 'clientid.txt', 'usernamecache.json', 'usercache.json'])
const skip = (name: string) => { const n = name.toLowerCase(); return SKIP.has(n) || /^launcher|\.basalt$|^hs_err_/.test(n) }

/** Tous les fichiers d'une instance, liens suivis, sans tourner en rond. */
async function walk(dir: string, rel = '', parents: string[] = []): Promise<{ rel: string; size: number }[]> {
  const here = await realpath(join(dir, rel))
  if (parents.includes(here)) return []
  const out: { rel: string; size: number }[] = []
  for (const e of await readdir(here)) {
    if ((!rel && skip(e)) || e === 'session.lock') continue
    const path = join(rel, e), s = await stat(join(dir, path)).catch(() => null)
    if (s?.isDirectory()) out.push(...await walk(dir, path, [...parents, here]))
    else if (s?.isFile()) out.push({ rel: path, size: s.size })
  }
  return out
}

/** Copie une instance d'un autre launcher dans Basalt. L'originale reste intacte. */
export async function importForeign(o: { from: Foreign; root: string; instances: Instances; modrinth: Modrinth; memoryMb: number; known: string[]; step: (label: string) => Progress }): Promise<Instance> {
  const { from: f, instances } = o
  if (f.problem) throw new Error(f.problem)
  if (!o.known.includes(f.mcVersion)) throw new Error(`Minecraft ${f.mcVersion} n'existe pas chez Mojang`)
  let version = f.loaderVersion
  if (f.loader !== 'vanilla') {
    // Une version du loader qui n'est plus proposée laisse la place à celle conseillée.
    const list = await loaderVersions(o.root, f.loader, f.mcVersion)
    if (!list.some(v => v.version === version)) version = await latestLoader(o.root, f.loader, f.mcVersion)
  }
  const inst = await instances.create({ name: f.name, mcVersion: f.mcVersion, loader: f.loader, loaderVersion: version, memoryMb: f.memoryMb ?? o.memoryMb })
  try {
    const copying = o.step('Copie des fichiers')
    copying(0, 1)
    const to = instances.gameDir(inst.id), files = await walk(f.gameDir), total = files.reduce((s, x) => s + x.size, 0) || 1
    let done = 0, next = 0
    const dirs = new Set(files.map(x => dirname(x.rel)))
    for (const d of dirs) await mkdir(join(to, d), { recursive: true })
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < files.length) {
        const x = files[next++]
        // Sur Mac, la copie partage l'espace disque de l'originale tant qu'aucune ne change.
        await copyFile(join(f.gameDir, x.rel), join(to, x.rel), constants.COPYFILE_FICLONE)
        copying(done += x.size, total)
      }
    }))
    o.step('Reconnaissance des mods')(0, 1)
    await o.modrinth.recognize(inst.id).catch(() => {})
    return await instances.update(inst.id, i => { i.playSeconds = f.playSeconds ?? 0; i.lastPlayed = f.lastPlayed })
  } catch (e) {
    await instances.remove(inst.id)
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOSPC') throw new Error("Il n'y a plus assez de place sur le disque")
    if (code === 'EBUSY') throw new Error("Un fichier est utilisé. Ferme Minecraft et l'autre launcher, puis réessaie.")
    if (code === 'EPERM' || code === 'EACCES') throw new Error("Basalt n'a pas le droit de lire ce dossier")
    throw e
  }
}
