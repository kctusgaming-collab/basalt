import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ContentItem, ContentKind, ContentUpdate, Instance, Loader, PackMeta, Project, ProjectKind, ProjectVersion, SearchHit, SearchQuery, SearchResult } from '../shared/types'
import { FOLDERS, type Instances } from './instances'
import { download, downloadAll, getJson, type Download, type Progress } from './net'
import { LOADER_NAMES } from './loaders'
import { joinLast, migrate, recordPack } from './packs'
import { readZip, safeJoin, writeZip, type ZipEntry } from './zip'

const API = 'https://api.modrinth.com/v2'
/** Seuls hébergeurs autorisés par le format .mrpack. */
const PACK_HOSTS = new Set(['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com'])

interface VFile { url: string; filename: string; primary: boolean; size: number; hashes: { sha1: string; sha512: string } }
export interface MVersion {
  id: string
  project_id: string
  name: string
  game_versions: string[]
  loaders: string[]
  version_number: string
  version_type: 'release' | 'beta' | 'alpha'
  date_published: string
  files: VFile[]
  dependencies: { version_id?: string | null; project_id?: string | null; dependency_type: string }[]
}
interface MProject { id: string; title: string; icon_url?: string; project_type: string }
export interface PackIndex {
  formatVersion: number
  game: string
  name: string
  dependencies: Record<string, string>
  files: { path: string; hashes: { sha1: string; sha512: string }; env?: { client: string; server?: string }; downloads: string[]; fileSize: number }[]
}

export function searchUrl(q: SearchQuery): string {
  const facets = [[`project_type:${q.loader === 'paper' ? 'plugin' : q.kind}`]]
  if (q.kind === 'mod') facets.push(loadersFor('mod', q.loader).map(l => `categories:${l}`), q.server ? ['server_side:required', 'server_side:optional'] : ['client_side:required', 'client_side:optional'])
  if (q.kind === 'modpack') facets.push(MODDED.map(l => `categories:${l}`))
  if (q.kind === 'shader') facets.push(['categories:iris'])
  if (q.category) facets.push([`categories:${q.category}`])
  if (q.mcVersion) facets.push([`versions:${q.mcVersion}`])
  return `${API}/search?${new URLSearchParams({ query: q.query, index: q.sort, offset: String(q.offset), limit: '20', facets: JSON.stringify(facets) })}`
}

const MODDED = ['fabric', 'neoforge', 'forge', 'quilt']
/** Loaders acceptés par Modrinth pour un type de contenu dans une instance donnée. Quilt lit aussi les mods Fabric. */
const loadersFor = (kind: ProjectKind, loader?: Loader): string[] =>
  kind === 'shader' ? ['iris'] : kind === 'resourcepack' ? ['minecraft'] : kind === 'mod' && loader && loader !== 'vanilla' ? loader === 'quilt' ? ['quilt', 'fabric'] : loader === 'paper' ? ['paper', 'spigot', 'bukkit'] : [loader] : MODDED
/** Le mod qui affiche les shaders : Oculus est la version Forge d'Iris. */
const shaderMod = (loader: Loader) => loader === 'forge' ? 'GchcoXML' : 'YL57xq9U'
const PACK_LOADERS: Record<string, Loader> = { 'fabric-loader': 'fabric', 'quilt-loader': 'quilt', forge: 'forge', neoforge: 'neoforge' }

export const NO_MODS = 'Cette instance est sans mods. Choisis une instance Fabric, Forge, NeoForge ou Quilt.'

export async function sha512(path: string): Promise<string> {
  const hash = createHash('sha512')
  for await (const c of createReadStream(path)) hash.update(c)
  return hash.digest('hex')
}

/** La version stable la plus récente, sinon la plus récente tout court. */
export function bestVersion(list: MVersion[]): MVersion | undefined {
  const sorted = [...list].sort((a, b) => b.date_published.localeCompare(a.date_published))
  return sorted.find(v => v.version_type === 'release') ?? sorted[0]
}
const primary = (v: MVersion) => {
  const f = v.files.find(f => f.primary) ?? v.files[0]
  if (!f) throw new Error('Cette version ne contient aucun fichier')
  return f
}
const id = (s: string) => encodeURIComponent(s)

/** Mise à jour prête à télécharger, qu'elle vienne de Modrinth ou de CurseForge. */
/** `local` : fichier déjà sur le disque, à copier au lieu de télécharger. */
export interface Plan { update: ContentUpdate; url: string; local?: string; hash: { sha512?: string; sha1?: string }; size: number; headers?: Record<string, string>; item: ContentItem; needs: string[] }

/** Rassemble les fichiers des mises à jour dans `staging`, nommés 0, 1, 2… */
async function gather(plans: Plan[], staging: string, progress: Progress): Promise<void> {
  await mkdir(staging, { recursive: true })
  await downloadAll(plans.flatMap((p, i) => p.local ? [] : [{ url: p.url, ...p.hash, size: p.size, headers: p.headers, path: join(staging, String(i)) }]), progress)
  for (const [i, p] of plans.entries()) if (p.local) await cp(p.local, join(staging, String(i)))
}

export class Modrinth {
  constructor(private root: string, private instances: Instances) {}

  async search(q: SearchQuery): Promise<SearchResult> {
    const r = await getJson<{ hits: SearchHit[]; total_hits: number }>(searchUrl(q))
    return { hits: r.hits, total: r.total_hits }
  }
  /** La version récente du jeu qui a déjà beaucoup de mods Fabric. Une sortie toute neuve en a trop peu. */
  async easyVersion(releases: string[]): Promise<string> {
    const last = releases.slice(0, 10)
    const counts = await Promise.all(last.map(mcVersion => this.search({ kind: 'mod', query: '', sort: 'downloads', offset: 0, loader: 'fabric', mcVersion }).then(r => r.total)))
    const most = Math.max(...counts)
    return last[counts.findIndex(n => n >= most * 0.6)]
  }
  details = (p: string) => getJson<Project>(`${API}/project/${id(p)}`)

  async versions(projectId: string, kind: ProjectKind, mc?: string, loader?: Loader): Promise<ProjectVersion[]> {
    const params = new URLSearchParams({ loaders: JSON.stringify(loadersFor(kind, loader)) })
    if (mc) params.set('game_versions', JSON.stringify([mc]))
    const list = await getJson<MVersion[]>(`${API}/project/${id(projectId)}/version?${params}`)
    return list.sort((a, b) => b.date_published.localeCompare(a.date_published)).slice(0, 60)
      .map(v => ({ id: v.id, name: v.name, number: v.version_number, type: v.version_type, date: v.date_published, gameVersions: v.game_versions, loaders: v.loaders }))
  }
  private project = (p: string) => getJson<MProject>(`${API}/project/${id(p)}`)

  private async versionFor(projectId: string, kind: ContentKind, mc: string, loader: Loader): Promise<MVersion | undefined> {
    const params = new URLSearchParams({ game_versions: JSON.stringify([mc]) })
    if (kind !== 'resourcepack') params.set('loaders', JSON.stringify(loadersFor(kind, loader)))
    return bestVersion(await getJson<MVersion[]>(`${API}/project/${id(projectId)}/version?${params}`))
  }

  /** Installe un projet et ses dépendances obligatoires. Renvoie les titres ajoutés. */
  async install(instanceId: string, projectId: string, kind: ContentKind, progress: Progress, versionId?: string): Promise<string[]> {
    const inst = await this.instances.get(instanceId)
    if (kind !== 'resourcepack' && inst.loader === 'vanilla') throw new Error(NO_MODS)
    const planned = new Map<string, { version: MVersion; kind: ContentKind; project: MProject }>()
    const installed = new Set(inst.content.map(c => c.projectId))
    const queue: { projectId?: string; versionId?: string; kind: ContentKind; root: boolean }[] = [{ projectId, versionId, kind, root: true }]
    // Les shaders ont besoin d'un mod pour s'afficher.
    if (kind === 'shader') queue.push({ projectId: shaderMod(inst.loader), kind: 'mod', root: false })

    while (queue.length) {
      const item = queue.shift()!
      if (item.projectId && (planned.has(item.projectId) || (!item.root && installed.has(item.projectId)))) continue
      const exact = item.versionId ? await getJson<MVersion>(`${API}/version/${id(item.versionId)}`) : undefined
      const pid = exact?.project_id ?? item.projectId
      if (!pid || planned.has(pid) || (!item.root && installed.has(pid))) continue
      const [project, version] = await Promise.all([this.project(pid), exact ?? this.versionFor(pid, item.kind, inst.mcVersion, inst.loader)])
      if (!version) throw new Error(`${project.title} n'est pas disponible pour Minecraft ${inst.mcVersion}${item.kind === 'mod' && inst.loader !== 'vanilla' ? ` avec ${LOADER_NAMES[inst.loader]}` : ''}`)
      planned.set(project.id, { version, kind: item.kind, project })
      for (const d of version.dependencies) {
        if (d.dependency_type === 'required') queue.push({ projectId: d.project_id ?? undefined, versionId: d.version_id ?? undefined, kind: 'mod', root: false })
      }
    }

    const items = [...planned.values()].map(p => ({ ...p, file: primary(p.version) }))
    await downloadAll(items.map(({ kind, file }) => ({
      url: file.url, sha512: file.hashes.sha512, size: file.size, path: this.instances.contentPath(instanceId, kind, file.filename),
    })), progress)
    await this.instances.update(instanceId, async i => {
      for (const { project, version, kind, file } of items) {
        for (const old of i.content.filter(c => c.projectId === project.id && c.file !== file.filename)) {
          await this.instances.deleteFile(instanceId, old.kind, old.file)
        }
        i.content = i.content.filter(c => c.projectId !== project.id && !(c.kind === kind && c.file === file.filename))
        i.content.push({ kind, file: file.filename, enabled: true, title: project.title, icon: project.icon_url, projectId: project.id, versionId: version.id, versionName: version.version_number })
      }
    })
    return items.map(i => i.project.title)
  }

  /** Empreinte de chaque fichier de contenu présent sur le disque. */
  private async hashes(inst: Instance) {
    return Promise.all(inst.content.map(async item => {
      const base = this.instances.contentPath(inst.id, item.kind, item.file)
      const path = item.enabled ? base : base + '.disabled'
      return { item, path, hash: await sha512(path) }
    }))
  }
  private byHash = (path: string, hashes: string[], extra = {}) => hashes.length
    ? getJson<Record<string, MVersion>>(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes, algorithm: 'sha512', ...extra }) })
    : Promise.resolve({} as Record<string, MVersion>)

  /** Retrouve sur Modrinth des fichiers connus par leur seule empreinte SHA-1. */
  async bySha1(hashes: string[]): Promise<Map<string, VFile>> {
    const found = await this.byHash('version_files', hashes, { algorithm: 'sha1' })
    return new Map(Object.entries(found).flatMap(([h, v]) => { const f = v.files.find(f => f.hashes.sha1 === h); return f ? [[h, f] as const] : [] }))
  }

  /** Cherche les mises à jour, y compris des fichiers ajoutés à la main. */
  async checkUpdates(instanceId: string): Promise<ContentUpdate[]> {
    const inst = await this.instances.get(instanceId)
    // Les mods du joueur se mettent à jour depuis ses propres projets.
    const files = (await this.hashes(inst)).filter(f => !f.item.projectId?.startsWith('own:'))
    const current = await this.byHash('version_files', files.map(f => f.hash))
    const found: ContentUpdate[] = []
    for (const kind of Object.keys(FOLDERS) as ContentKind[]) {
      // Qui utilise une version stable ne reçoit que des versions stables.
      for (const stable of [true, false]) {
        const group = files.filter(f => f.item.kind === kind && current[f.hash] && (current[f.hash].version_type === 'release') === stable)
        const latest = await this.byHash('version_files/update', group.map(f => f.hash), {
          loaders: loadersFor(kind, inst.loader), game_versions: [inst.mcVersion], ...(stable && { version_types: ['release'] }),
        })
        for (const { item, hash } of group) {
          const from = current[hash], to = latest[hash]
          if (!to || to.id === from.id || to.date_published <= from.date_published || (stable && to.version_type !== 'release')) continue
          found.push({ kind, file: item.file, title: item.title, from: from.version_number, to: to.version_number, versionId: to.id })
        }
      }
    }
    return found
  }

  /** Ce qu'il faut télécharger pour appliquer ces mises à jour. */
  async plan(updates: ContentUpdate[]): Promise<Plan[]> {
    return Promise.all(updates.map(async u => {
      const version = await getJson<MVersion>(`${API}/version/${id(u.versionId)}`), file = primary(version), project = await this.project(version.project_id)
      return {
        update: u, url: file.url, hash: { sha512: file.hashes.sha512 }, size: file.size,
        item: { kind: u.kind, file: file.filename, enabled: true, title: project.title, icon: project.icon_url, projectId: project.id, versionId: version.id, versionName: version.version_number },
        needs: u.kind === 'mod' ? version.dependencies.flatMap(d => d.dependency_type === 'required' && d.project_id ? [d.project_id] : []) : [],
      }
    }))
  }

  /** Cherche chaque mod pour une autre version du jeu. `off` : ceux qui n'y existent pas. */
  async planMove(inst: Instance, mc: string, loader: Loader): Promise<{ plans: Plan[]; off: ContentItem[] }> {
    const mods = (await this.hashes(inst)).filter(h => h.item.kind === 'mod' && !/^(cf|own):/.test(h.item.projectId ?? '')), plans: Plan[] = [], off: ContentItem[] = []
    if (loader === 'vanilla' || !mods.length) return { plans, off: mods.map(m => m.item) }
    const o = { loaders: loadersFor('mod', loader), game_versions: [mc] }, hashes = mods.map(m => m.hash)
    const [stable, any] = await Promise.all([this.byHash('version_files/update', hashes, { ...o, version_types: ['release'] }), this.byHash('version_files/update', hashes, o)])
    for (const { item, hash } of mods) {
      const v = stable[hash] ?? any[hash]
      if (!v) { off.push(item); continue }
      const file = primary(v)
      if (file.hashes.sha512 === hash) continue
      plans.push({
        update: { kind: item.kind, file: item.file, title: item.title, from: item.versionName ?? '', to: v.version_number, versionId: v.id }, url: file.url, hash: { sha512: file.hashes.sha512 }, size: file.size,
        item: { ...item, file: file.filename, projectId: v.project_id, versionId: v.id, versionName: v.version_number, curse: undefined },
        needs: v.dependencies.flatMap(d => d.dependency_type === 'required' && d.project_id ? [d.project_id] : []),
      })
    }
    return { plans, off }
  }

  /** Passe l'instance à une autre version. Renvoie les titres des mods désactivés ou introuvables. */
  async move(instanceId: string, to: Pick<Instance, 'mcVersion' | 'loader' | 'loaderVersion'>, found: { plans: Plan[]; off: ContentItem[] }, progress: Progress): Promise<string[]> {
    const staging = join(this.root, 'tmp', randomBytes(6).toString('hex')), inst = await this.instances.get(instanceId)
    const plans = found.plans.map(p => ({ ...p, old: inst.content.find(c => c.kind === p.update.kind && c.file === p.update.file)! })).filter(p => p.old)
    const failed = found.off.filter(c => c.enabled).map(c => c.title)
    let now: Instance
    try {
      await gather(plans, staging, progress)
      now = await migrate(this.instances, instanceId, to, staging, plans, found.off)
    } finally { await rm(staging, { recursive: true, force: true }) }
    const have = new Set(now.content.map(c => c.projectId))
    for (const need of new Set(plans.filter(p => p.old.enabled).flatMap(p => p.needs))) {
      if (have.has(need)) continue
      // Une dépendance absente n'empêche pas le changement : le joueur en est prévenu.
      await this.install(instanceId, need, 'mod', progress).catch(async () => { failed.push((await this.project(need).catch(() => null))?.title ?? need) })
    }
    await joinLast(this.instances, instanceId, now)
    return failed
  }

  async applyUpdates(instanceId: string, plans: Plan[], progress: Progress): Promise<void> {
    const inst = await this.instances.get(instanceId)
    const ready = plans.flatMap(p => { const old = inst.content.find(c => c.kind === p.update.kind && c.file === p.update.file); return old ? [{ ...p, old }] : [] })
    if (!ready.length) return
    const staging = join(this.root, 'tmp', randomBytes(6).toString('hex'))
    try {
      // Rien n'est remplacé avant que tous les fichiers soient téléchargés et vérifiés.
      await gather(ready, staging, progress)
      await this.instances.replace(instanceId, staging, ready)
    } finally { await rm(staging, { recursive: true, force: true }) }
    // Une nouvelle version peut demander une nouvelle dépendance.
    const installed = new Set((await this.instances.get(instanceId)).content.map(c => c.projectId))
    for (const p of plans.flatMap(p => p.needs)) {
      if (installed.has(p)) continue
      await this.install(instanceId, p, 'mod', progress)
      installed.add(p)
    }
  }

  /** Exporte une instance en .mrpack : liens Modrinth, plus les fichiers inconnus et les réglages. */
  /** `invite` : fichiers d'une invitation, qui laisse à l'ami ses propres touches et réglages. */
  async exportPack(instanceId: string, out: string, loaderVersion: string | undefined, invite?: ZipEntry[]): Promise<void> {
    const inst = await this.instances.get(instanceId)
    const gameDir = this.instances.gameDir(instanceId)
    const files = (await this.hashes(inst)).filter(f => f.item.enabled)
    const known = await this.byHash('version_files', files.map(f => f.hash))
    const index: PackIndex & { versionId: string } = {
      formatVersion: 1, game: 'minecraft', versionId: '1.0.0', name: inst.name, files: [],
      dependencies: { minecraft: inst.mcVersion, ...(loaderVersion && { [inst.loader === 'fabric' || inst.loader === 'quilt' ? `${inst.loader}-loader` : inst.loader]: loaderVersion }) },
    }
    const entries: ZipEntry[] = []
    for (const { item, path, hash } of files) {
      const rel = `${FOLDERS[item.kind]}/${item.file}`
      const file = known[hash]?.files.find(f => f.hashes.sha512 === hash)
      if (file) index.files.push({ path: rel, hashes: file.hashes, env: { client: 'required', server: 'optional' }, downloads: [file.url], fileSize: file.size })
      else entries.push({ name: `overrides/${rel}`, path })
    }
    entries.push({ name: 'overrides/config', path: join(gameDir, 'config') }, ...(invite ?? [{ name: 'overrides/options.txt', path: join(gameDir, 'options.txt') }]))
    await writeZip(out, [{ name: 'modrinth.index.json', data: Buffer.from(JSON.stringify(index, null, 2)) }, ...entries])
  }

  /** Ajoute un fichier local dans le bon dossier selon son contenu. */
  async addFile(instanceId: string, path: string): Promise<void> {
    const name = path.split(/[\\/]/).pop()!
    let kind = (/\.jar$/i.test(name) ? 'mod' : undefined) as ContentKind | undefined
    if (/\.zip$/i.test(name)) await readZip(path, n => { if (n.startsWith('shaders/')) kind = 'shader'; else if (n === 'pack.mcmeta') kind ??= 'resourcepack'; return null })
    if (!kind) throw new Error(`${name} n'est ni un mod, ni un pack de textures, ni un shader`)
    if (kind !== 'resourcepack' && (await this.instances.get(instanceId)).loader === 'vanilla') throw new Error(NO_MODS)
    await cp(path, this.instances.contentPath(instanceId, kind, name))
  }

  async installPack(projectId: string, memoryMb: number, step: (label: string) => Progress, versionId?: string): Promise<Instance> {
    const [project, version] = await Promise.all([this.project(projectId), versionId ? getJson<MVersion>(`${API}/version/${id(versionId)}`) : this.latestPack(projectId)])
    if (!version) throw new Error("Ce modpack n'a aucune version que Basalt peut lancer")
    const file = primary(version)
    const tmp = join(this.root, 'tmp', `${randomBytes(6).toString('hex')}.mrpack`)
    step('Téléchargement du modpack')(0, 1)
    try {
      await download({ url: file.url, sha512: file.hashes.sha512, size: file.size, path: tmp })
      return await this.importPack(tmp, memoryMb, step, project.icon_url, { projectId: project.id, versionId: version.id, versionName: version.version_number, title: project.title })
    } finally { await rm(tmp, { force: true }) }
  }

  private latestPack = async (p: string) => bestVersion(await getJson<MVersion[]>(`${API}/project/${id(p)}/version?loaders=${id(JSON.stringify(MODDED))}`))

  async importPack(path: string, memoryMb: number, step: (label: string) => Progress, icon?: string, pack?: PackMeta): Promise<Instance> {
    let raw: string | undefined
    await readZip(path, n => n === 'modrinth.index.json' ? b => { raw = b.toString('utf8') } : null)
    if (!raw) throw new Error("Ce fichier n'est pas un modpack Modrinth")
    const index = JSON.parse(raw) as PackIndex
    if (index.formatVersion !== 1 || index.game !== 'minecraft') throw new Error('Format de modpack non pris en charge')
    const mc = index.dependencies.minecraft
    const key = Object.keys(PACK_LOADERS).find(l => index.dependencies[l])
    const loader = key ? PACK_LOADERS[key] : 'vanilla', loaderVersion = key && index.dependencies[key]

    const inst = await this.instances.create({ name: index.name, mcVersion: mc, loader, loaderVersion, memoryMb, icon })
    try {
      const gameDir = this.instances.gameDir(inst.id)
      const files = index.files.filter(f => f.env?.client !== 'unsupported')
      await downloadAll(files.map((f): Download => {
        const url = f.downloads.find(u => { const x = new URL(u); return x.protocol === 'https:' && PACK_HOSTS.has(x.hostname) })
        if (!url) throw new Error(`Source de téléchargement interdite pour ${f.path}`)
        return { url, sha512: f.hashes.sha512, size: f.fileSize, path: safeJoin(gameDir, f.path) }
      }), step('Mods du modpack'))
      // client-overrides passe après overrides pour avoir le dernier mot.
      for (const prefix of ['overrides/', 'client-overrides/']) {
        await readZip(path, n => n.startsWith(prefix) ? safeJoin(gameDir, n.slice(prefix.length)) : null)
      }
      const content = await this.identify(files).catch(() => [])
      // Un fichier .mrpack téléchargé à la main se reconnaît à son empreinte.
      pack ??= await this.whichPack(path).catch(() => undefined)
      const done = await this.instances.update(inst.id, i => {
        i.pack = pack
        for (const c of i.content) Object.assign(c, content.find(k => k.kind === c.kind && k.file === c.file), { enabled: c.enabled })
      })
      if (pack) await recordPack(this.instances, inst.id)
      return done
    } catch (e) {
      await this.instances.remove(inst.id)
      throw e
    }
  }

  private async whichPack(path: string): Promise<PackMeta | undefined> {
    const v = Object.values(await this.byHash('version_files', [await sha512(path)]))[0]
    return v && { projectId: v.project_id, versionId: v.id, versionName: v.version_number, title: (await this.project(v.project_id)).title }
  }

  /** Retrouve les titres et icônes du contenu déjà présent dans une instance. */
  async recognize(instanceId: string): Promise<void> {
    const files = await this.hashes(await this.instances.get(instanceId))
    const found = await this.identify(files.map(f => ({ path: `${FOLDERS[f.item.kind]}/${f.item.file}`, hashes: { sha1: '', sha512: f.hash }, downloads: [], fileSize: 0 })))
    await this.instances.update(instanceId, i => {
      for (const c of i.content) Object.assign(c, found.find(k => k.kind === c.kind && k.file === c.file), { enabled: c.enabled })
    })
  }

  /** Retrouve les titres et icônes des fichiers d'un modpack à partir de leur empreinte. */
  private async identify(files: PackIndex['files']): Promise<ContentItem[]> {
    if (!files.length) return []
    const versions = await this.byHash('version_files', files.map(f => f.hashes.sha512))
    const ids = [...new Set(Object.values(versions).map(v => v.project_id))]
    const projects = new Map<string, MProject>()
    for (let i = 0; i < ids.length; i += 100) {
      for (const p of await getJson<MProject[]>(`${API}/projects?ids=${id(JSON.stringify(ids.slice(i, i + 100)))}`)) projects.set(p.id, p)
    }
    return files.flatMap(f => {
      const v = versions[f.hashes.sha512], p = v && projects.get(v.project_id)
      const [folder, name, ...rest] = f.path.split('/')
      const kind = (Object.keys(FOLDERS) as ContentKind[]).find(k => FOLDERS[k] === folder)
      if (!p || !kind || rest.length) return []
      return [{ kind, file: name.replace(/\.disabled$/, ''), enabled: true, title: p.title, icon: p.icon_url, projectId: p.id, versionId: v.id, versionName: v.version_number }]
    })
  }
}
