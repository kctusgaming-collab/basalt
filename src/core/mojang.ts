import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { arch, platform, release } from 'node:os'
import { dirname, join } from 'node:path'
import type { GameVersion } from '../shared/types'
import { cachedJson, download, downloadAll, exists, getJson, lock, type Download, type Progress } from './net'
import { readZip, safeJoin } from './zip'

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const RUNTIMES = 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'

export interface Rule {
  action: 'allow' | 'disallow'
  os?: { name?: string; arch?: string; version?: string; versionRange?: { min?: string; max?: string } }
  features?: Record<string, boolean>
}
export type Arg = string | { rules: Rule[]; value: string | string[] }
interface Artifact { path: string; sha1: string; size: number; url: string }
export interface Library {
  name: string
  url?: string
  sha1?: string
  size?: number
  rules?: Rule[]
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> }
}
export interface VersionJson {
  id: string
  type: string
  mainClass: string
  assets: string
  assetIndex: { id: string; url: string; sha1: string; size: number }
  downloads: { client: { url: string; sha1: string; size: number }; client_mappings?: { url: string; sha1: string; size: number }; server?: { url: string; sha1: string; size: number }; server_mappings?: { url: string; sha1: string; size: number } }
  libraries: Library[]
  arguments?: { game: Arg[]; jvm: Arg[] }
  minecraftArguments?: string
  javaVersion?: { component: string; majorVersion: number }
  logging?: { client?: { argument: string; file: { id: string; url: string; sha1: string; size: number } } }
}

export interface Target { platform: string; arch: string; version: string }
const HOST: Target = { platform: platform(), arch: arch(), version: release() }
const osOf = (t: Target) => ({
  name: ({ win32: 'windows', darwin: 'osx' } as Record<string, string>)[t.platform] ?? 'linux',
  arch: ({ ia32: 'x86', arm64: 'arm64' } as Record<string, string>)[t.arch] ?? 'x86_64',
  version: t.version,
})

/**
 * Sur un Mac Apple Silicon, les versions sans bibliothèques arm64 (avant la 1.19)
 * doivent tourner avec un Java Intel, à travers Rosetta.
 */
export function effectiveTarget(t: Target, libraries: Library[]): Target {
  const native = libraries.some(l => l.name.endsWith(':natives-macos-arm64'))
  return t.platform === 'darwin' && t.arch === 'arm64' && !native ? { ...t, arch: 'x64' } : t
}

export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(n => parseInt(n) || 0), y = b.split('.').map(n => parseInt(n) || 0)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

export function allowed(rules: Rule[] | undefined, features: Record<string, boolean> = {}, os = osOf(HOST)): boolean {
  if (!rules?.length) return true
  let ok = false
  for (const r of rules) {
    const o = r.os
    const match = (!o || (
      (!o.name || o.name === os.name) &&
      (!o.arch || o.arch === os.arch) &&
      (!o.version || new RegExp(o.version).test(os.version)) &&
      (!o.versionRange?.min || compareVersions(os.version, o.versionRange.min) >= 0) &&
      (!o.versionRange?.max || compareVersions(os.version, o.versionRange.max) < 0)
    )) && Object.entries(r.features ?? {}).every(([k, v]) => !!features[k] === v)
    if (match) ok = r.action === 'allow'
  }
  return ok
}

export function mavenPath(name: string): string {
  const [coords, ext = 'jar'] = name.split('@')
  const [group, artifact, version, classifier] = coords.split(':')
  return `${group.replaceAll('.', '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`
}

/** Fusionne les bibliothèques : celles du loader remplacent celles du jeu. */
export function mergeLibraries(game: Library[], loader: Library[]): Library[] {
  const key = (l: Library) => {
    const [g, a, , c] = l.name.split('@')[0].split(':')
    return `${g}:${a}:${c ?? ''}`
  }
  const overridden = new Set(loader.map(key))
  return [...loader, ...game.filter(l => !overridden.has(key(l)))]
}

/** Certaines anciennes versions pointent vers les anciens serveurs de Mojang : même contenu ici. */
const official = (url: string) => url.replace('https://launcher.mojang.com/v1/objects/', 'https://piston-data.mojang.com/v1/objects/').replace('https://launchermeta.mojang.com/', 'https://piston-meta.mojang.com/')

export interface GameFiles { json: VersionJson; libraries: string; classpath: string[]; java: string; natives: string; assetsRoot: string; gameAssets: string; logConfig?: string }

export class Mojang {
  constructor(private root: string, private host: Target = HOST) {}
  private meta = (...p: string[]) => join(this.root, 'meta', ...p)

  private manifest() {
    return cachedJson<{ versions: (GameVersion & { url: string; sha1: string })[] }>(MANIFEST, this.meta('versions.json'))
  }
  async versions(): Promise<GameVersion[]> {
    return (await this.manifest()).versions.map(({ id, type, releaseTime }) => ({ id, type, releaseTime }))
  }
  async version(id: string): Promise<VersionJson> {
    const v = (await this.manifest()).versions.find(v => v.id === id)
    if (!v) throw new Error(`La version ${id} de Minecraft n'existe pas`)
    return cachedJson<VersionJson>(v.url, this.meta('versions', `${id}-${v.sha1.slice(0, 8)}.json`), true)
  }

  /** Le strict nécessaire pour installer un loader : Java et le jeu d'origine. */
  base(id: string, step: (label: string) => Progress): Promise<{ java: string; client: string; mappings?: Omit<Download, 'path'> }> {
    return lock(`game:${this.root}`, async () => {
      const json = await this.version(id)
      const java = await this.java(json.javaVersion?.component ?? 'jre-legacy', effectiveTarget(this.host, json.libraries), step('Java'))
      const client = this.client(id)
      await downloadAll([{ ...json.downloads.client, url: official(json.downloads.client.url), path: client }], step('Fichiers du jeu'))
      const names = json.downloads.client_mappings
      return { java, client, mappings: names && { ...names, url: official(names.url) } }
    })
  }
  /** Java et le serveur officiel, posé à l'endroit demandé. */
  server(id: string, path: string, step: (label: string) => Progress): Promise<{ java: string; mappings?: Omit<Download, 'path'> }> {
    return lock(`game:${this.root}`, async () => {
      const json = await this.version(id), { server, server_mappings: names } = json.downloads
      if (!server) throw new Error(`Mojang ne fournit pas de serveur pour Minecraft ${id}`)
      const java = await this.java(json.javaVersion?.component ?? 'jre-legacy', effectiveTarget(this.host, json.libraries), step('Java'))
      await downloadAll([{ ...server, url: official(server.url), path }], step('Serveur de Minecraft'))
      return { java, mappings: names && { ...names, url: official(names.url) } }
    })
  }
  private client = (id: string) => join(this.root, 'versions', id, `${id}.jar`)

  /** Installe tout ce qui est partagé entre instances. `loaderLibs` vient du loader. */
  install(id: string, loaderLibs: Library[], gameDir: string, step: (label: string) => Progress): Promise<GameFiles> {
    return lock(`game:${this.root}`, async () => {
      step('Préparation')(0, 1)
      const json = await this.version(id)
      const target = effectiveTarget(this.host, json.libraries)
      const java = await this.java(json.javaVersion?.component ?? 'jre-legacy', target, step('Java'))
      const { classpath, natives } = await this.libraries(json, loaderLibs, target, step('Fichiers du jeu'))
      const gameAssets = await this.assets(json, gameDir, step('Sons et textures'))
      let logConfig: string | undefined
      const log = json.logging?.client
      if (log) {
        logConfig = join(this.root, 'assets', 'log_configs', log.file.id)
        await download({ ...log.file, url: official(log.file.url), path: logConfig })
      }
      return { json, libraries: join(this.root, 'libraries'), classpath, java, natives, assetsRoot: join(this.root, 'assets'), gameAssets, logConfig }
    })
  }

  private async libraries(json: VersionJson, loaderLibs: Library[], target: Target, progress: Progress) {
    const os = osOf(target)
    const libDir = join(this.root, 'libraries')
    const client = this.client(json.id)
    const natives = join(this.root, 'natives', json.id)
    const list: Download[] = [{ ...json.downloads.client, url: official(json.downloads.client.url), path: client }]
    const classpath: string[] = []
    const extract: { path: string; exclude: string[] }[] = []
    for (const lib of mergeLibraries(json.libraries, loaderLibs)) {
      if (!allowed(lib.rules, {}, os)) continue
      const artifact = lib.downloads?.artifact
      const classifier = lib.natives?.[os.name]?.replace('${arch}', os.arch === 'x86' ? '32' : '64')
      const native = classifier ? lib.downloads?.classifiers?.[classifier] : undefined
      if (native) {
        const path = safeJoin(libDir, native.path)
        list.push({ url: native.url, sha1: native.sha1, size: native.size, path })
        extract.push({ path, exclude: lib.extract?.exclude ?? [] })
      }
      if (artifact || !lib.downloads) {
        const rel = artifact?.path ?? mavenPath(lib.name)
        const path = safeJoin(libDir, rel)
        // Sans adresse, le fichier a déjà été créé par l'installateur du loader.
        if (artifact?.url !== '') list.push({
          url: artifact?.url ?? `${(lib.url ?? 'https://libraries.minecraft.net/').replace(/\/?$/, '/')}${rel}`,
          sha1: artifact?.sha1 ?? lib.sha1, size: artifact?.size ?? lib.size, path,
        })
        classpath.push(path)
      }
    }
    classpath.push(client)
    await downloadAll(list, progress)
    // Les versions récentes attendent ces sous-dossiers.
    for (const d of ['java', 'jna', 'lwjgl', 'netty']) await mkdir(join(natives, d), { recursive: true })
    for (const n of extract) {
      const todo: string[] = []
      await readZip(n.path, name => { if (!n.exclude.some(x => name.startsWith(x))) todo.push(name); return null })
      const missing = new Set<string>()
      for (const t of todo) if (!(await exists(safeJoin(natives, t)))) missing.add(t)
      if (missing.size) await readZip(n.path, name => missing.has(name) ? safeJoin(natives, name) : null)
    }
    return { classpath: [...new Set(classpath)], natives }
  }

  private async assets(json: VersionJson, gameDir: string, progress: Progress): Promise<string> {
    const root = join(this.root, 'assets')
    const indexPath = join(root, 'indexes', `${json.assetIndex.id}.json`)
    await download({ ...json.assetIndex, url: official(json.assetIndex.url), path: indexPath })
    const index = JSON.parse(await readFile(indexPath, 'utf8')) as {
      objects: Record<string, { hash: string; size: number }>; virtual?: boolean; map_to_resources?: boolean
    }
    const local = (h: string) => join(root, 'objects', h.slice(0, 2), h)
    await downloadAll(Object.values(index.objects).map(o => ({
      url: `https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`, sha1: o.hash, size: o.size, path: local(o.hash),
    })), progress, 32)
    if (!index.virtual && !index.map_to_resources) return root
    // Avant la 1.7.10, le jeu lit les ressources sous leur vrai nom.
    const dest = index.map_to_resources ? join(gameDir, 'resources') : join(root, 'virtual', json.assetIndex.id)
    for (const [name, o] of Object.entries(index.objects)) {
      const path = safeJoin(dest, name)
      if (await exists(path)) continue
      await mkdir(dirname(path), { recursive: true })
      await copyFile(local(o.hash), path)
    }
    return dest
  }

  /** Télécharge le Java officiel de Mojang adapté à la version du jeu. */
  private async java(component: string, target: Target, progress: Progress): Promise<string> {
    type Entry = { manifest: { url: string }; version: { name: string } }
    const all = await cachedJson<Record<string, Record<string, Entry[]>>>(RUNTIMES, this.meta('java.json'))
    const keys = ({
      'win32-x64': ['windows-x64'], 'win32-arm64': ['windows-arm64', 'windows-x64'], 'win32-ia32': ['windows-x86'],
      'linux-x64': ['linux'], 'linux-ia32': ['linux-i386'],
      'darwin-x64': ['mac-os'], 'darwin-arm64': ['mac-os-arm64', 'mac-os'],
    } as Record<string, string[]>)[`${target.platform}-${target.arch}`] ?? []
    const key = keys.find(k => all[k]?.[component]?.length)
    if (!key) throw new Error(`Mojang ne fournit pas Java (${component}) pour ce système`)
    const entry = all[key][component][0]
    const dir = join(this.root, 'java', `${component}-${key}`)
    const exe = join(dir, ...({ win32: ['bin', 'javaw.exe'], darwin: ['jre.bundle', 'Contents', 'Home', 'bin', 'java'] } as Record<string, string[]>)[target.platform] ?? ['bin', 'java'])
    const marker = join(dir, '.version')
    if ((await readFile(marker, 'utf8').catch(() => '')) === entry.version.name && await exists(exe)) return exe
    type F = { type: string; executable?: boolean; target?: string; downloads?: { raw: { url: string; sha1: string; size: number } } }
    const { files } = await getJson<{ files: Record<string, F> }>(entry.manifest.url)
    await downloadAll(Object.entries(files).filter(([, f]) => f.type === 'file').map(([name, f]) => ({
      ...f.downloads!.raw, path: safeJoin(dir, name), executable: f.executable,
    })), progress)
    for (const [name, f] of Object.entries(files)) {
      if (f.type !== 'link' || !f.target) continue
      const path = safeJoin(dir, name)
      safeJoin(dir, join(dirname(name), f.target))
      await mkdir(dirname(path), { recursive: true })
      await symlink(f.target, path).catch(e => { if (e.code !== 'EEXIST') throw e })
    }
    await writeFile(marker, entry.version.name)
    return exe
  }
}
