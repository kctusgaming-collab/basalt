import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { delimiter, join, relative } from 'node:path'
import type { Loader, LoaderVersion } from '../shared/types'
import { compareVersions, mavenPath, type Arg, type Library, type Mojang } from './mojang'
import { cached, cachedJson, download, downloadAll, exists, getText, lock, writeJson, type Progress } from './net'
import { readZip, safeJoin } from './zip'

/** Ce qu'un loader ajoute à la version officielle du jeu. */
export interface LoaderProfile {
  mainClass: string
  libraries: Library[]
  arguments?: { game?: Arg[]; jvm?: Arg[] }
  minecraftArguments?: string
}
type Modded = Exclude<Loader, 'vanilla'>
export const LOADER_NAMES: Record<Modded, string> = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt' }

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
  if (loader === 'fabric' || loader === 'quilt') {
    return cachedJson<LoaderProfile>(`${loader === 'quilt' ? QUILT : FABRIC}/${encodeURIComponent(mc)}/${encodeURIComponent(version)}/profile/json`, join(root, 'meta', 'loaders', `${loader}-${mc}-${version}.json`), true)
  }
  return lock(`loader:${root}`, () => installForge(root, mojang, loader, mc, version, step))
}

/** Profil du loader, et tous les fichiers que son installateur dépose sous `libraries`. */
export async function loaderInstall(root: string, mojang: Mojang, loader: Modded, mc: string, version: string, step: (label: string) => Progress): Promise<{ profile: LoaderProfile; files: string[] }> {
  const read = async () => JSON.parse(await readFile(join(root, 'meta', 'loaders', `${loader}-${mc}-${version}.json`), 'utf8')) as { files: string[]; tools?: string[] }
  let profile = await loaderProfile(root, mojang, loader, mc, version, step)
  if (loader === 'fabric' || loader === 'quilt') return { profile, files: [] }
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
  data?: Record<string, { client: string }>
  processors?: Processor[]
  libraries?: Library[]
  /** Ancien format, jusqu'à la 1.12. */
  install?: { path: string; filePath: string }
  versionInfo?: Omit<LoaderProfile, 'libraries'> & { libraries: (Library & { clientreq?: boolean })[] }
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
  let url: string
  if (loader === 'forge') {
    const full = (await forgeList(root)).find(v => v === `${mc}-${version}` || v.startsWith(`${mc}-${version}-`))
    if (!full) throw new Error(`Forge ${version} n'existe pas pour Minecraft ${mc}`)
    url = `${FORGE}/${full}/forge-${full}-installer.jar`
  } else {
    // Le tout premier NeoForge, en 1.20.1, portait encore le nom de Forge.
    url = mc === '1.20.1' ? `${NEO}/forge/1.20.1-${version}/forge-1.20.1-${version}-installer.jar` : `${NEO}/neoforge/${version}/neoforge-${version}-installer.jar`
  }
  const work = join(root, 'tmp', randomBytes(6).toString('hex')), installer = join(work, 'installer.jar')
  try {
    await mkdir(work, { recursive: true })
    await download({ url, path: installer, sha1: (await getText(`${url}.sha1`)).trim().slice(0, 40) })
    let raw = '', rawVersion = ''
    await readZip(installer, n => n === 'install_profile.json' ? b => { raw = b.toString('utf8') } : n === 'version.json' ? b => { rawVersion = b.toString('utf8') } : null)
    if (!raw) throw new Error(`L'installateur de ${name} est illisible`)
    const spec = JSON.parse(raw) as InstallProfile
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

/** Applique les étapes de l'installateur (renommage, correctifs). Renvoie les fichiers créés. */
async function runProcessors(spec: InstallProfile, o: { root: string; libs: string; work: string; installer: string; mc: string; name: string; mojang: Mojang; step: (label: string) => Progress }): Promise<string[]> {
  const todo = (spec.processors ?? []).filter(p => !p.sides || p.sides.includes('client'))
  if (!todo.length) return []
  const { java, client, mappings } = await o.mojang.base(o.mc, o.step)
  const lib = (coords: string) => safeJoin(o.libs, mavenPath(coords))
  await downloadAll((spec.libraries ?? []).flatMap(l => {
    const a = l.downloads?.artifact
    return a?.url ? [{ url: a.url, sha1: a.sha1, size: a.size, path: safeJoin(o.libs, a.path) }] : []
  }), o.step(`Outils de ${o.name}`))

  const value = (v: string) => /^\[.*\]$/.test(v) ? lib(v.slice(1, -1)) : /^'.*'$/s.test(v) ? v.slice(1, -1) : v
  const vars: Record<string, string> = {
    SIDE: 'client', MINECRAFT_JAR: client, MINECRAFT_VERSION: o.mc, ROOT: o.root, INSTALLER: o.installer, LIBRARY_DIR: o.libs,
  }
  const made: string[] = []
  for (const [k, { client: v }] of Object.entries(spec.data ?? {})) {
    vars[k] = v.startsWith('/') ? safeJoin(o.work, v.slice(1)) : value(v)
    if (v.startsWith('[')) made.push(vars[k])
  }
  const fill = (s: string) => value(s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m))
  const progress = o.step(`Installation de ${o.name}`)
  for (const [i, p] of todo.entries()) {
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
    const p = spawn(java, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { out = (out + d).slice(-4000) })
    p.once('error', e => ko(new Error("Java n'a pas pu démarrer", { cause: e })))
    p.once('close', code => code === 0 ? ok() : ko(new Error(`L'installation de ${name} a échoué : ${(out.split('\n').findLast(l => /(Exception|Error)\b/.test(l)) ?? out.trim().split('\n').pop())?.trim().slice(0, 200) || `code ${code}`}`)))
  })
}
