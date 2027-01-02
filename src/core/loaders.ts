import { Cancelled, checkStop, stopSignal } from './cancel'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { basename, delimiter, join, relative } from 'node:path'
import type { Instance, Loader, LoaderVersion } from '../shared/types'
import { compareVersions, mavenPath, type Arg, type Library, type Mojang } from './mojang'
import { cached, cachedJson, download, downloadAll, type Download, exists, getJson, getText, lock, writeJson, type Progress } from './net'
import { readZip, safeJoin } from './zip'

/** Ce qu'un loader ajoute à la version officielle du jeu. */
export interface LoaderProfile {
  mainClass: string
  libraries: Library[]
  arguments?: { game?: Arg[]; jvm?: Arg[] }
  minecraftArguments?: string
}
type Modded = Exclude<Loader, 'vanilla'>
export const LOADER_NAMES: Record<Modded, string> = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', paper: 'Paper' }

const PAPER = 'https://fill.papermc.io/v3/projects/paper'
interface PaperBuild { id: number; channel: string; downloads: Record<string, { name: string; size: number; url: string; checksums: { sha256: string } }> }

const FABRIC = 'https://meta.fabricmc.net/v2/versions/loader'
const QUILT = 'https://meta.quiltmc.org/v3/versions/loader'
const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const NEO = 'https://maven.neoforged.net/releases/net/neoforged'
const NEO_LIST = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'

/** NeoForge 21.1.200 → Minecraft 1.21.1 ; depuis 2026, 26.4.1.7 → 26.4.1 et 26.1.0.19 → 26.1. */
export function neoforgeGame(version: string): string {
  const [a, b, c] = version.split('-')[0].split('.')
  if (Number(a) >= 26) return c === '0' ? `${a}.${b}` : `${a}.${b}.${c}`
  return b === '0' ? `1.${a}` : `1.${a}.${b}`
}

const forgeList = (root: string) => cached(join(root, 'meta', 'loaders', 'forge.json'), false, async () =>
  [...(await getText(`${FORGE}/maven-metadata.xml`)).matchAll(/<version>([^<]+)<\/version>/g)].map(m => m[1]))

/** Versions du loader pour une version du jeu, la plus récente en premier. */
export async function loaderVersions(root: string, loader: Loader, mc: string): Promise<LoaderVersion[]> {
  const dir = join(root, 'meta', 'loaders')
  if (loader === 'fabric') {
    const list = await cachedJson<{ loader: { version: string; stable: boolean } }[]>(`${FABRIC}/${encodeURIComponent(mc)}`, join(dir, `fabric-${mc}.json`))
    return list.map(l => ({ version: l.loader.version, recommended: l.loader.stable }))
  }
  if (loader === 'quilt') {
    const list = await cachedJson<{ loader: { version: string } }[]>(`${QUILT}/${encodeURIComponent(mc)}`, join(dir, `quilt-${mc}.json`))
    return list.map(l => ({ version: l.loader.version, recommended: !l.loader.version.includes('-') })).sort((a, b) => Number(b.recommended) - Number(a.recommended) || compareVersions(b.version, a.version))
  }
  if (loader === 'forge') {
    // Avant la 1.7.10, Forge s'installait autrement.
    if (compareVersions(mc, '1.7.10') < 0) return []
    const [all, { promos }] = await Promise.all([forgeList(root), cachedJson<{ promos: Record<string, string> }>(PROMOS, join(dir, 'forge-promos.json'))])
    const best = promos[`${mc}-recommended`]
    return all.filter(v => v.startsWith(`${mc}-`)).map(v => v.slice(mc.length + 1).split('-')[0]).sort((a, b) => compareVersions(b, a))
      .map(version => ({ version, recommended: version === best }))
  }
  if (loader === 'paper') {
    const { versions } = await cachedJson<{ versions: Record<string, string[]> }>(PAPER, join(dir, 'paper.json'))
    if (compareVersions(mc, '1.8') < 0 || !Object.values(versions).flat().includes(mc)) return []
    const list = await cachedJson<PaperBuild[]>(`${PAPER}/versions/${encodeURIComponent(mc)}/builds`, join(dir, `paper-${mc}.json`))
    return list.map(b => ({ version: String(b.id), recommended: b.channel === 'STABLE' || b.channel === 'RECOMMENDED' })).sort((a, b) => Number(b.version) - Number(a.version))
  }
  if (loader === 'neoforge') {
    const { versions } = await cachedJson<{ versions: string[] }>(NEO_LIST, join(dir, 'neoforge.json'))
    return versions.filter(v => neoforgeGame(v) === mc).sort((a, b) => compareVersions(b, a)).map(version => ({ version, recommended: !version.includes('-') }))
  }
  return []
}

export async function latestLoader(root: string, loader: Modded, mc: string): Promise<string> {
  const list = await loaderVersions(root, loader, mc)
  const pick = list.find(v => v.recommended) ?? list[0]
  if (!pick) throw new Error(`${LOADER_NAMES[loader]} n'est pas disponible pour Minecraft ${mc}`)
  return pick.version
}

export async function loaderProfile(root: string, mojang: Mojang, loader: Modded, mc: string, version: string, step: (label: string) => Progress): Promise<LoaderProfile> {
  if (!/^[\w.+-]+$/.test(version)) throw new Error(`Version de ${LOADER_NAMES[loader]} invalide`)
  if (loader === 'paper') throw new Error('Paper ne sert que pour les serveurs')
  if (loader === 'fabric' || loader === 'quilt') {
    return cachedJson<LoaderProfile>(`${loader === 'quilt' ? QUILT : FABRIC}/${encodeURIComponent(mc)}/${encodeURIComponent(version)}/profile/json`, join(root, 'meta', 'loaders', `${loader}-${mc}-${version}.json`), true)
  }
  return lock(`loader:${root}`, () => installForge(root, mojang, loader, mc, version, step))
}

/** Profil du loader, et tous les fichiers que son installateur dépose sous `libraries`. */
export async function loaderInstall(root: string, mojang: Mojang, loader: Modded, mc: string, version: string, step: (label: string) => Progress): Promise<{ profile: LoaderProfile; files: string[] }> {
  const read = async () => JSON.parse(await readFile(join(root, 'meta', 'loaders', `${loader}-${mc}-${version}.json`), 'utf8')) as { files: string[]; tools?: string[] }
  let profile = await loaderProfile(root, mojang, loader, mc, version, step)
  if (loader === 'fabric' || loader === 'quilt' || loader === 'paper') return { profile, files: [] }
  let saved = await read()
  // Avant la 0.6, cette liste n'était pas gardée : on refait l'installation une fois.
  if (!saved.tools) {
    profile = await lock(`loader:${root}`, () => installForge(root, mojang, loader, mc, version, step, true))
    saved = await read()
  }
  return { profile, files: [...new Set([...saved.files, ...saved.tools ?? []])] }
}

interface Processor { sides?: string[]; jar: string; classpath: string[]; args: string[]; outputs?: Record<string, string> }
interface InstallProfile {
  data?: Record<string, { client: string; server: string }>
  processors?: Processor[]
  libraries?: Library[]
  /** Fichier à poser à côté du serveur, et place du serveur officiel. */
  path?: string
  serverJarPath?: string
  /** Ancien format, jusqu'à la 1.12. */
  install?: { path: string; filePath: string }
  versionInfo?: Omit<LoaderProfile, 'libraries'> & { libraries: (Library & { clientreq?: boolean; serverreq?: boolean })[] }
}

/** Installe Forge ou NeoForge comme le fait leur installateur officiel, sans ouvrir sa fenêtre. */
async function installForge(root: string, mojang: Mojang, loader: 'forge' | 'neoforge', mc: string, version: string, step: (label: string) => Progress, again = false): Promise<LoaderProfile> {
  const name = LOADER_NAMES[loader], libs = join(root, 'libraries')
  const saved = join(root, 'meta', 'loaders', `${loader}-${mc}-${version}.json`)
  if (!again) try {
    const known = JSON.parse(await readFile(saved, 'utf8')) as { profile: LoaderProfile; files: string[] }
    if ((await Promise.all(known.files.map(f => exists(safeJoin(libs, f))))).every(Boolean)) return known.profile
  } catch { /* pas encore installé */ }

  step(`Téléchargement de ${name}`)(0, 1)
  const work = join(root, 'tmp', randomBytes(6).toString('hex')), installer = join(work, 'installer.jar')
  try {
    const { spec, rawVersion } = await fetchInstaller(root, loader, mc, version, work)
    const files: string[] = []
    let profile: LoaderProfile

    if (spec.versionInfo && spec.install) {
      const jar = mavenPath(spec.install.path)
      await readZip(installer, n => n === spec.install!.filePath ? safeJoin(libs, jar) : null)
      files.push(jar)
      profile = {
        mainClass: spec.versionInfo.mainClass, minecraftArguments: spec.versionInfo.minecraftArguments,
        libraries: spec.versionInfo.libraries.filter(l => l.clientreq !== false).map(l => ({ name: l.name, url: l.url?.replace(/^http:/, 'https:') })),
      }
    } else {
      profile = JSON.parse(rawVersion) as LoaderProfile
      await readZip(installer, n => n.startsWith('maven/') ? safeJoin(libs, n.slice(6)) : n.startsWith('data/') ? safeJoin(work, n) : null)
      for (const l of profile.libraries) if (l.downloads?.artifact && !l.downloads.artifact.url) files.push(l.downloads.artifact.path)
      files.push(...await runProcessors(spec, { root, libs, work, installer, mc, name, mojang, step }))
    }
    const { mainClass, libraries, arguments: args, minecraftArguments } = profile
    profile = { mainClass, libraries, arguments: args, minecraftArguments }
    for (const f of files) if (!(await exists(safeJoin(libs, f)))) throw new Error(`L'installation de ${name} est incomplète. Relance l'instance pour réessayer.`)
    const tools = (spec.libraries ?? []).flatMap(l => l.downloads?.artifact ? [l.downloads.artifact.path] : [])
    await writeJson(saved, { profile, files, tools })
    return profile
  } finally { await rm(work, { recursive: true, force: true }) }
}

/** Télécharge l'installateur officiel et lit ce qu'il contient. */
async function fetchInstaller(root: string, loader: 'forge' | 'neoforge', mc: string, version: string, work: string): Promise<{ spec: InstallProfile; rawVersion: string }> {
  const name = LOADER_NAMES[loader], installer = join(work, 'installer.jar')
  let url: string
  if (loader === 'forge') {
    const full = (await forgeList(root)).find(v => v === `${mc}-${version}` || v.startsWith(`${mc}-${version}-`))
    if (!full) throw new Error(`Forge ${version} n'existe pas pour Minecraft ${mc}`)
    url = `${FORGE}/${full}/forge-${full}-installer.jar`
  } else {
    // Le tout premier NeoForge, en 1.20.1, portait encore le nom de Forge.
    url = mc === '1.20.1' ? `${NEO}/forge/1.20.1-${version}/forge-1.20.1-${version}-installer.jar` : `${NEO}/neoforge/${version}/neoforge-${version}-installer.jar`
  }
  await mkdir(work, { recursive: true })
  await download({ url, path: installer, sha1: (await getText(`${url}.sha1`)).trim().slice(0, 40) })
  let raw = '', rawVersion = ''
  await readZip(installer, n => n === 'install_profile.json' ? b => { raw = b.toString('utf8') } : n === 'version.json' ? b => { rawVersion = b.toString('utf8') } : null)
  if (!raw) throw new Error(`L'installateur de ${name} est illisible`)
  return { spec: JSON.parse(raw) as InstallProfile, rawVersion }
}

/** Applique les étapes de l'installateur (renommage, correctifs). Renvoie les fichiers créés. */
async function runProcessors(spec: InstallProfile, o: { side?: 'server'; jar?: { java: string; client: string; mappings?: Omit<Download, 'path'> }; root: string; libs: string; work: string; installer: string; mc: string; name: string; mojang: Mojang; step: (label: string) => Progress }): Promise<string[]> {
  const side = o.side ?? 'client'
  const todo = (spec.processors ?? []).filter(p => !p.sides || p.sides.includes(side))
  if (!todo.length) return []
  const { java, client, mappings } = o.jar ?? await o.mojang.base(o.mc, o.step)
  const lib = (coords: string) => safeJoin(o.libs, mavenPath(coords))
  await downloadAll((spec.libraries ?? []).flatMap(l => {
    const a = l.downloads?.artifact
    return a?.url ? [{ url: a.url, sha1: a.sha1, size: a.size, path: safeJoin(o.libs, a.path) }] : []
  }), o.step(`Outils de ${o.name}`))

  const value = (v: string) => /^\[.*\]$/.test(v) ? lib(v.slice(1, -1)) : /^'.*'$/s.test(v) ? v.slice(1, -1) : v
  const vars: Record<string, string> = {
    SIDE: side, MINECRAFT_JAR: client, MINECRAFT_VERSION: o.mc, ROOT: o.root, INSTALLER: o.installer, LIBRARY_DIR: o.libs,
  }
  const made: string[] = []
  for (const [k, both] of Object.entries(spec.data ?? {})) {
    const v = both[side]
    vars[k] = v.startsWith('/') ? safeJoin(o.work, v.slice(1)) : value(v)
    if (v.startsWith('[')) made.push(vars[k])
  }
  const fill = (s: string) => value(s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m))
  const progress = o.step(`Installation de ${o.name}`)
  for (const [i, p] of todo.entries()) {
    checkStop()
    progress(i, todo.length)
    const args = p.args.map(fill)
    // L'outil passe par un ancien serveur de Mojang : on télécharge ce fichier nous-mêmes, et on le vérifie.
    if (mappings && args.includes('DOWNLOAD_MOJMAPS')) {
      await rm(args[args.indexOf('--output') + 1], { force: true })
      await download({ ...mappings, path: args[args.indexOf('--output') + 1] })
      continue
    }
    const jar = lib(p.jar)
    let main = ''
    await readZip(jar, n => n === 'META-INF/MANIFEST.MF' ? b => { main = /^Main-Class:\s*(\S+)/m.exec(b.toString('utf8'))?.[1] ?? '' } : null)
    if (!main) throw new Error(`Un outil de ${o.name} est illisible`)
    await runJava(java, ['-cp', [jar, ...p.classpath.map(lib)].join(delimiter), main, ...args], o.work, o.name)
  }
  progress(todo.length, todo.length)
  const kept = await Promise.all(made.map(async f => await exists(f) ? relative(o.libs, f).replaceAll('\\', '/') : null))
  // PATCHED est le jeu modifié : sans lui, rien ne démarre.
  if (spec.data?.PATCHED && !(await exists(vars.PATCHED))) throw new Error(`L'installation de ${o.name} n'a pas produit le jeu modifié`)
  return kept.filter(f => f !== null)
}

function runJava(java: string, args: string[], cwd: string, name: string): Promise<void> {
  return new Promise((ok, ko) => {
    const p = spawn(java, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), stop = stopSignal(), kill = () => { p.kill('SIGKILL') }
    if (stop?.aborted) kill()
    stop?.addEventListener('abort', kill, { once: true })
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { out = (out + d).slice(-4000) })
    p.once('error', e => ko(new Error("Java n'a pas pu démarrer", { cause: e })))
    p.once('close', () => stop?.removeEventListener('abort', kill))
    p.once('close', code => stop?.aborted ? ko(new Cancelled()) : code === 0 ? ok() : ko(new Error(`L'installation de ${name} a échoué : ${(out.split('\n').findLast(l => /(Exception|Error)\b/.test(l)) ?? out.trim().split('\n').pop())?.trim().slice(0, 200) || `code ${code}`}`)))
  })
}

/** Télécharge des bibliothèques dans un dossier, et renvoie leurs chemins. */
async function fetchLibraries(libs: string, list: Library[], progress: Progress): Promise<string[]> {
  const all = list.map(l => { const a = l.downloads?.artifact, rel = a?.path ?? mavenPath(l.name); return { url: a?.url ?? `${(l.url ?? 'https://libraries.minecraft.net/').replace(/^http:/, 'https:').replace(/\/?$/, '/')}${rel}`, sha1: a?.sha1 ?? l.sha1, size: a?.size ?? l.size, path: safeJoin(libs, rel) } })
  // Sans adresse, le fichier est fourni par l'installateur.
  await downloadAll(all.filter(d => d.url), progress)
  return all.map(d => d.path)
}

/** Installe dans son dossier tout ce qu'il faut pour faire tourner un serveur. Renvoie Java et la fin de sa commande. */
export async function serverSoftware({ root, mojang, inst, dir, step }: { root: string; mojang: Mojang; inst: Instance; dir: string; step: (label: string) => Progress }): Promise<{ java: string; args: string[] }> {
  const { mcVersion: mc, loader, loaderVersion: version = '' } = inst, libs = join(dir, 'libraries'), saved = join(dir, 'basalt-server.json'), key = `${loader} ${mc} ${version}`
  const known = await readFile(saved, 'utf8').then(s => JSON.parse(s) as { key: string; args: string[] }, () => null)
  // Une autre version : l'ancienne partirait en morceaux dans la nouvelle.
  if (known && known.key !== key) for (const f of [saved, libs, join(dir, 'versions'), join(dir, 'server.jar'), join(dir, 'cache'), join(dir, 'paper.jar'), join(dir, '.fabric'), join(dir, '.quilt')]) await rm(f, { recursive: true, force: true, maxRetries: 3 })
  // Paper part du serveur officiel, qu'il cherche à cet endroit.
  const jar = loader === 'paper' ? join(dir, 'cache', `mojang_${mc}.jar`) : join(dir, 'server.jar'), base = await mojang.server(mc, jar, step)
  if (known?.key === key && await exists(libs).then(l => l || loader === 'vanilla' || loader === 'paper')) return { java: base.java, args: known.args }
  if (loader !== 'vanilla' && !/^[\w.+-]+$/.test(version)) throw new Error(`Version de ${LOADER_NAMES[loader]} invalide`)
  let args: string[]
  if (loader === 'vanilla') args = ['-jar', 'server.jar']
  else if (loader === 'paper') {
    const b = await getJson<PaperBuild>(`${PAPER}/versions/${encodeURIComponent(mc)}/builds/${encodeURIComponent(version)}`), f = b.downloads['server:default']
    const got = step('Téléchargement de Paper')
    await download({ url: f.url, sha256: f.checksums.sha256, size: f.size, path: join(dir, 'paper.jar'), onBytes: n => got(Math.round(n / 1048576), Math.round(f.size / 1048576)) })
    // Les vieux Paper attendent 20 secondes pour dire qu'ils sont vieux.
    args = ['-DIReallyKnowWhatIAmDoingISwear=true', '-jar', 'paper.jar']
  } else if (loader === 'fabric' || loader === 'quilt') {
    const p = await getJson<{ mainClass: string; libraries: Library[] }>(`${loader === 'quilt' ? QUILT : FABRIC}/${encodeURIComponent(mc)}/${encodeURIComponent(version)}/server/json`)
    const paths = await fetchLibraries(libs, p.libraries, step(`Téléchargement de ${LOADER_NAMES[loader]}`))
    args = [`-D${loader === 'quilt' ? 'loader' : 'fabric'}.gameJarPath=server.jar`, '-cp', paths.map(f => relative(dir, f)).join(delimiter), p.mainClass]
  } else args = await forgeServer({ root, mojang, loader, mc, version, dir, libs, base, step })
  await writeJson(saved, { key, args })
  return { java: base.java, args }
}

async function forgeServer(o: { root: string; mojang: Mojang; loader: 'forge' | 'neoforge'; mc: string; version: string; dir: string; libs: string; base: { java: string; mappings?: Omit<Download, 'path'> }; step: (label: string) => Progress }): Promise<string[]> {
  const { root, loader, mc, dir, libs, step } = o, name = LOADER_NAMES[loader], work = join(root, 'tmp', randomBytes(6).toString('hex')), installer = join(work, 'installer.jar')
  step(`Téléchargement de ${name}`)(0, 1)
  try {
    const { spec, rawVersion } = await fetchInstaller(root, loader, mc, o.version, work)
    // Le fichier principal des anciens Forge cherche le serveur officiel sous ce nom.
    const place = safeJoin(dir, (spec.serverJarPath ?? '{ROOT}/minecraft_server.{MINECRAFT_VERSION}.jar').replace('{LIBRARY_DIR}', '{ROOT}/libraries').replace(/^\{ROOT\}\//, '').replaceAll('{MINECRAFT_VERSION}', mc))
    await mkdir(join(place, '..'), { recursive: true })
    await copyFile(join(dir, 'server.jar'), place)
    if (spec.versionInfo && spec.install) {
      const main = basename(spec.install.filePath)
      await readZip(installer, n => n === spec.install!.filePath ? safeJoin(dir, main) : null)
      await fetchLibraries(libs, spec.versionInfo.libraries.filter(l => l.serverreq === true), step(`Bibliothèques de ${name}`))
      return ['-jar', main]
    }
    await readZip(installer, n => n.startsWith('maven/') ? safeJoin(libs, n.slice(6)) : n.startsWith('data/') ? safeJoin(work, n) : null)
    await fetchLibraries(libs, (JSON.parse(rawVersion) as LoaderProfile).libraries, step(`Bibliothèques de ${name}`))
    await runProcessors(spec, { side: 'server', jar: { java: o.base.java, client: place, mappings: o.base.mappings }, root: dir, libs, work, installer, mc, name, mojang: o.mojang, step })
    let main = ''
    if (spec.path) { main = basename(mavenPath(spec.path)); const from = safeJoin(libs, mavenPath(spec.path)); if (await exists(from)) await copyFile(from, join(dir, main)); else main = '' }
    // Depuis la 1.17, la commande est écrite dans un fichier.
    const folder = join(libs, 'net', ...(loader === 'neoforge' && mc !== '1.20.1' ? ['neoforged', 'neoforge'] : loader === 'neoforge' ? ['neoforged', 'forge'] : ['minecraftforge', 'forge']))
    for (const v of await readdir(folder).catch(() => [])) {
      const file = join(folder, v, process.platform === 'win32' ? 'win_args.txt' : 'unix_args.txt')
      if (await exists(file)) return [`@${relative(dir, file).replaceAll('\\', '/')}`]
    }
    if (!main) throw new Error(`L'installation de ${name} est incomplète. Relance le serveur pour réessayer.`)
    return ['-jar', main]
  } finally { await rm(work, { recursive: true, force: true }) }
}
