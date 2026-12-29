import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ContentItem, ContentKind, ContentUpdate, Instance, Loader, Missing, PackMeta, Project, ProjectKind, ProjectVersion, SearchQuery, SearchResult } from '../shared/types'
import { loaderOf } from './foreign'
import { type Instances } from './instances'
import { NO_MODS, type Modrinth, type Plan } from './modrinth'
import { download, downloadAll, getJson, HttpError, type Download, type Progress } from './net'
import { recordPack } from './packs'
import { readZip, safeJoin } from './zip'

const API = 'https://api.curseforge.com/v1'
const MINECRAFT = 432
const CLASS: Record<ProjectKind, number> = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552 }
const PAGE: Record<ProjectKind, string> = { mod: 'mc-mods', modpack: 'modpacks', resourcepack: 'texture-packs', shader: 'shaders' }
/** Quilt lit les mods Fabric, bien plus nombreux sur CurseForge. */
const LOADER: Partial<Record<Loader, number>> = { forge: 1, fabric: 4, quilt: 4, neoforge: 6 }
const LOADER_TAGS: Record<string, string> = { Forge: 'forge', Fabric: 'fabric', Quilt: 'quilt', NeoForge: 'neoforge' }
const SORT = { relevance: 2, downloads: 6, updated: 3, newest: 11 }

interface CMod {
  id: number; name: string; slug: string; summary: string; downloadCount: number; thumbsUpCount?: number; dateModified: string; classId?: number
  logo?: { url: string; thumbnailUrl?: string } | null; authors: { name: string }[]; screenshots?: { url: string; title?: string }[]
  links?: { websiteUrl?: string; issuesUrl?: string | null; sourceUrl?: string | null; wikiUrl?: string | null }
}
interface CFile {
  id: number; modId: number; displayName: string; fileName: string; releaseType: 1 | 2 | 3; fileDate: string; fileLength: number; downloadUrl: string | null
  hashes: { value: string; algo: number }[]; gameVersions: string[]; dependencies?: { modId: number; relationType: number }[]
}
interface Manifest {
  manifestType: string; name?: string; overrides?: string
  minecraft: { version: string; modLoaders?: { id: string; primary?: boolean }[] }
  files: { projectID: number; fileID: number; required?: boolean }[]
}

export const isCurse = (projectId: string | undefined) => !!projectId?.startsWith('cf:')
const idOf = (projectId: string) => { const n = Number(projectId.slice(3)); if (!Number.isInteger(n) || n <= 0) throw new Error('Projet inconnu'); return n }
const sha1Of = (f: CFile) => f.hashes.find(h => h.algo === 1)?.value.toLowerCase()
const newest = (list: CFile[]) => { const s = [...list].sort((a, b) => b.fileDate.localeCompare(a.fileDate)); return s.find(f => f.releaseType === 1) ?? s[0] }
const kindOf = (classId?: number) => (['mod', 'resourcepack', 'shader'] as const).find(k => CLASS[k] === classId)
const fileName = (f: CFile) => { if (!f.fileName || /[\\/]/.test(f.fileName) || f.fileName.startsWith('.')) throw new Error('Nom de fichier interdit'); return f.fileName }

/** Lit la fiche d'un modpack CurseForge. Null si l'archive est autre chose. */
export async function curseManifest(path: string): Promise<Manifest | null> {
  let raw = ''
  await readZip(path, n => n === 'manifest.json' ? b => { raw = b.toString('utf8') } : null)
  try { const m = JSON.parse(raw) as Manifest; return m.manifestType === 'minecraftModpack' && m.minecraft?.version && Array.isArray(m.files) ? m : null } catch { return null }
}

/** Client CurseForge. La clé vient du joueur, ou de la fabrication de Basalt ; elle n'est jamais dans le code. */
export class CurseForge {
  constructor(private root: string, private instances: Instances, private modrinth: Modrinth, private key: () => string) {}

  private async call<T>(path: string, body?: unknown, key = this.key()): Promise<T> {
    if (!key) throw new Error("Ajoute d'abord ta clé CurseForge dans les réglages de Basalt")
    try {
      return await getJson<T>(API + path, { headers: { Accept: 'application/json', 'x-api-key': key, ...(body !== undefined && { 'Content-Type': 'application/json' }) }, ...(body !== undefined && { method: 'POST', body: JSON.stringify(body) }) })
    } catch (e) {
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new Error('CurseForge refuse cette clé. Vérifie-la dans les réglages de Basalt.', { cause: e })
      throw e
    }
  }
  private data = async <T>(path: string, body?: unknown) => (await this.call<{ data: T }>(path, body)).data
  check = async (key: string) => { await this.call(`/games/${MINECRAFT}`, undefined, key) }

  async search(q: SearchQuery): Promise<SearchResult> {
    const p = new URLSearchParams({ gameId: String(MINECRAFT), classId: String(CLASS[q.kind]), searchFilter: q.query, sortField: String(SORT[q.sort]), sortOrder: 'desc', index: String(q.offset), pageSize: '20' })
    if (q.mcVersion) p.set('gameVersion', q.mcVersion)
    if (q.kind === 'mod' && q.loader && LOADER[q.loader]) p.set('modLoaderType', String(LOADER[q.loader]))
    const r = await this.call<{ data: CMod[]; pagination: { totalCount: number } }>(`/mods/search?${p}`)
    return {
      // CurseForge ne donne jamais plus de 10 000 résultats.
      total: Math.min(r.pagination.totalCount, 10_000 - 20),
      hits: r.data.map(m => ({ project_id: `cf:${m.id}`, slug: m.slug, title: m.name, description: m.summary, author: m.authors[0]?.name ?? '?', icon_url: m.logo?.thumbnailUrl || m.logo?.url || undefined, downloads: m.downloadCount, follows: 0, categories: [] })),
    }
  }

  async details(projectId: string): Promise<Project> {
    const n = idOf(projectId), [m, body] = await Promise.all([this.data<CMod>(`/mods/${n}`), this.data<string>(`/mods/${n}/description`)])
    return {
      id: projectId, slug: m.slug, title: m.name, description: m.summary, body, icon_url: m.logo?.url || undefined, downloads: m.downloadCount, followers: m.thumbsUpCount ?? 0, updated: m.dateModified,
      categories: [], gallery: (m.screenshots ?? []).map(s => ({ url: s.url, title: s.title, featured: false })), source_url: m.links?.sourceUrl ?? undefined, issues_url: m.links?.issuesUrl ?? undefined, wiki_url: m.links?.wikiUrl ?? undefined, page: m.links?.websiteUrl,
    }
  }

  private files(mod: number, kind: ProjectKind, mc?: string, loader?: Loader): Promise<CFile[]> {
    const p = new URLSearchParams({ pageSize: '50' })
    if (mc) p.set('gameVersion', mc)
    if (kind === 'mod' && loader && LOADER[loader]) p.set('modLoaderType', String(LOADER[loader]))
    return this.data<CFile[]>(`/mods/${mod}/files?${p}`)
  }
  async versions(projectId: string, kind: ProjectKind, mc?: string, loader?: Loader): Promise<ProjectVersion[]> {
    return (await this.files(idOf(projectId), kind, mc, loader)).sort((a, b) => b.fileDate.localeCompare(a.fileDate)).map(f => ({
      id: String(f.id), name: f.displayName, number: f.displayName, type: f.releaseType === 1 ? 'release' : f.releaseType === 2 ? 'beta' : 'alpha', date: f.fileDate,
      gameVersions: f.gameVersions.filter(v => /^\d/.test(v)), loaders: f.gameVersions.flatMap(v => LOADER_TAGS[v] ?? []),
    }))
  }

  /** Depuis juillet 2026, les fichiers aussi demandent la clé. Elle ne part jamais vers un autre site. */
  private from(url: string): Pick<Download, 'url' | 'headers'> {
    const u = new URL(url)
    return { url, headers: u.protocol === 'https:' && u.hostname.endsWith('.forgecdn.net') ? { 'x-api-key': this.key() } : undefined }
  }

  /** Adresse de chaque fichier. Si l'auteur la refuse à Basalt mais publie le même fichier sur Modrinth, on le prend là-bas. */
  private async sources(files: CFile[]): Promise<Map<number, string>> {
    const out = new Map<number, string>()
    for (const f of files) {
      if (!f.downloadUrl) continue
      const u = new URL(f.downloadUrl)
      if (u.protocol === 'https:' && u.hostname.endsWith('.forgecdn.net')) out.set(f.id, u.href)
    }
    const closed = files.filter(f => !out.has(f.id) && sha1Of(f))
    if (closed.length) {
      const known = await this.modrinth.bySha1(closed.map(f => sha1Of(f)!)).catch(() => new Map())
      for (const f of closed) { const k = known.get(sha1Of(f)!); if (k) out.set(f.id, k.url) }
    }
    return out
  }
  private item = (m: CMod, f: CFile, kind: ContentKind): ContentItem => ({ kind, file: fileName(f), enabled: true, title: m.name, icon: m.logo?.thumbnailUrl || m.logo?.url || undefined, projectId: `cf:${m.id}`, versionId: String(f.id), versionName: f.displayName, curse: m.id })
  private missing = (m: CMod, f: CFile, kind: ContentKind): Missing => ({ kind, file: fileName(f), title: m.name, url: `https://www.curseforge.com/minecraft/${PAGE[kind]}/${encodeURIComponent(m.slug)}/files/${f.id}` })

  /** Installe un projet et ses dépendances obligatoires. Renvoie les titres ajoutés. */
  async install(instanceId: string, projectId: string, kind: ContentKind, progress: Progress, versionId?: string): Promise<string[]> {
    const inst = await this.instances.get(instanceId)
    if (kind !== 'resourcepack' && inst.loader === 'vanilla') throw new Error(NO_MODS)
    const plans = new Map<number, { m: CMod; f: CFile; kind: ContentKind }>(), root = idOf(projectId)
    const have = new Set(inst.content.flatMap(c => c.curse ?? [])), titles = new Set(inst.content.map(c => c.title.toLowerCase()))
    const queue: { id: number; kind: ContentKind }[] = [{ id: root, kind }]
    while (queue.length) {
      const q = queue.shift()!
      if (plans.has(q.id) || (q.id !== root && have.has(q.id))) continue
      const m = await this.data<CMod>(`/mods/${q.id}`)
      // La même dépendance est peut-être déjà là, venue de Modrinth.
      if (q.id !== root && titles.has(m.name.toLowerCase())) continue
      const f = q.id === root && versionId ? await this.data<CFile>(`/mods/${q.id}/files/${encodeURIComponent(versionId)}`) : newest(await this.files(q.id, q.kind, inst.mcVersion, inst.loader))
      if (!f) throw new Error(`${m.name} n'est pas disponible pour Minecraft ${inst.mcVersion} avec cette instance`)
      plans.set(q.id, { m, f, kind: q.kind })
      for (const d of f.dependencies ?? []) if (d.relationType === 3) queue.push({ id: d.modId, kind: 'mod' })
    }
    const list = [...plans.values()], from = await this.sources(list.map(p => p.f))
    const ok = list.filter(p => from.has(p.f.id)), closed = list.filter(p => !from.has(p.f.id))
    await downloadAll(ok.map(p => ({ ...this.from(from.get(p.f.id)!), sha1: sha1Of(p.f), size: p.f.fileLength, path: this.instances.contentPath(instanceId, p.kind, fileName(p.f)) })), progress)
    await this.instances.update(instanceId, async i => {
      for (const { m, f, kind } of ok) {
        for (const old of i.content.filter(c => c.curse === m.id && c.file !== f.fileName)) await this.instances.deleteFile(instanceId, old.kind, old.file)
        i.content = [...i.content.filter(c => c.curse !== m.id && !(c.kind === kind && c.file === f.fileName)), this.item(m, f, kind)]
      }
      i.missing = [...(i.missing ?? []).filter(x => !closed.some(p => p.f.fileName === x.file)), ...closed.map(p => this.missing(p.m, p.f, p.kind))]
    })
    // Ce qui existe aussi sur Modrinth y est rattaché, pour ne rien installer en double.
    await this.modrinth.recognize(instanceId).catch(() => {})
    return ok.map(p => p.m.name)
  }

  async checkUpdates(instanceId: string): Promise<ContentUpdate[]> {
    const inst = await this.instances.get(instanceId), items = inst.content.filter(c => isCurse(c.projectId) && c.versionId)
    if (!items.length || !this.key()) return []
    const now = new Map((await this.data<CFile[]>('/mods/files', { fileIds: items.map(c => Number(c.versionId)) })).map(f => [String(f.id), f]))
    const found: ContentUpdate[] = []
    let next = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < items.length) {
        const c = items[next++], from = now.get(c.versionId!)
        if (!from) continue
        const list = await this.files(idOf(c.projectId!), c.kind, inst.mcVersion, inst.loader), to = newest(from.releaseType === 1 ? list.filter(f => f.releaseType === 1) : list)
        if (to && to.id !== from.id && to.fileDate > from.fileDate && (await this.sources([to])).size) found.push({ kind: c.kind, file: c.file, title: c.title, from: from.displayName, to: to.displayName, versionId: `cf:${c.projectId!.slice(3)}:${to.id}` })
      }
    }))
    return found
  }
  async plan(updates: ContentUpdate[]): Promise<Plan[]> {
    return Promise.all(updates.map(async u => {
      const [, mod, file] = u.versionId.split(':')
      const [m, f] = await Promise.all([this.data<CMod>(`/mods/${idOf(`cf:${mod}`)}`), this.data<CFile>(`/mods/${idOf(`cf:${mod}`)}/files/${encodeURIComponent(file)}`)])
      const url = (await this.sources([f])).get(f.id)
      if (!url) throw new Error(`${m.name} ne peut être téléchargé que sur le site de CurseForge`)
      return { update: u, ...this.from(url), hash: { sha1: sha1Of(f) }, size: f.fileLength, item: this.item(m, f, u.kind), needs: [] }
    }))
  }

  /** Cherche chaque mod venu de CurseForge pour une autre version du jeu. */
  async planMove(inst: Instance, mc: string, loader: Loader): Promise<{ plans: Plan[]; off: ContentItem[] }> {
    const mods = inst.content.filter(c => c.kind === 'mod' && isCurse(c.projectId)), plans: Plan[] = [], off: ContentItem[] = []
    let next = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < mods.length) {
        const c = mods[next++], list = loader === 'vanilla' ? [] : await this.files(idOf(c.projectId!), 'mod', mc, loader)
        if (list.some(f => String(f.id) === c.versionId)) continue
        const f = newest(list), url = f && (await this.sources([f])).get(f.id)
        if (!f || !url) { off.push(c); continue }
        plans.push({ update: { kind: c.kind, file: c.file, title: c.title, from: c.versionName ?? '', to: f.displayName, versionId: `${c.projectId}:${f.id}` }, ...this.from(url), hash: { sha1: sha1Of(f) }, size: f.fileLength, item: { ...c, file: fileName(f), versionId: String(f.id), versionName: f.displayName }, needs: [] })
      }
    }))
    return { plans, off }
  }

  async installPack(projectId: string, memoryMb: number, step: (label: string) => Progress, versionId?: string): Promise<Instance> {
    const n = idOf(projectId), m = await this.data<CMod>(`/mods/${n}`)
    const f = versionId ? await this.data<CFile>(`/mods/${n}/files/${encodeURIComponent(versionId)}`) : newest(await this.files(n, 'modpack'))
    const url = f && (await this.sources([f])).get(f.id)
    if (!url) throw new Error("L'auteur ne laisse télécharger ce modpack que sur le site de CurseForge. Prends-y le .zip, puis dépose-le dans Basalt.")
    const tmp = join(this.root, 'tmp', `${randomBytes(6).toString('hex')}.zip`)
    step('Téléchargement du modpack')(0, 1)
    try {
      await download({ ...this.from(url), sha1: sha1Of(f), size: f.fileLength, path: tmp })
      return await this.importPack(tmp, memoryMb, step, m.logo?.url || undefined, { projectId, versionId: String(f.id), versionName: f.displayName, title: m.name })
    } finally { await rm(tmp, { force: true }) }
  }

  async importPack(path: string, memoryMb: number, step: (label: string) => Progress, icon?: string, pack?: PackMeta): Promise<Instance> {
    const man = await curseManifest(path)
    if (!man) throw new Error("Ce fichier n'est pas un modpack CurseForge")
    const mc = man.minecraft.version, main = man.minecraft.modLoaders?.find(l => l.primary) ?? man.minecraft.modLoaders?.[0]
    const [, name, version] = /^([a-z]+)-(.+)$/i.exec(main?.id ?? '') ?? [], loader = loaderOf(name, version, mc)
    if (loader.problem) throw new Error(loader.problem)
    const wanted = man.files.filter(f => f.required !== false)
    step('Liste des mods')(0, 1)
    const [files, mods] = wanted.length ? await Promise.all([this.data<CFile[]>('/mods/files', { fileIds: wanted.map(f => f.fileID) }), this.data<CMod[]>('/mods', { modIds: [...new Set(wanted.map(f => f.projectID))] })]) : [[], []]
    const byId = new Map(mods.map(m => [m.id, m])), from = await this.sources(files)
    const found = files.flatMap(f => { const m = byId.get(f.modId), kind = kindOf(m?.classId); return m && kind ? [{ m, f, kind }] : [] })
    // Un mod retiré de CurseForge ne doit pas disparaître sans un mot.
    const gone = wanted.filter(w => !found.some(p => p.f.id === w.fileID))
    if (gone.length) throw new Error(gone.length === 1 ? "Un fichier de ce modpack n'existe plus sur CurseForge. Essaie une autre version du modpack." : `${gone.length} fichiers de ce modpack n'existent plus sur CurseForge. Essaie une autre version du modpack.`)

    const inst = await this.instances.create({ name: man.name || 'Modpack CurseForge', mcVersion: mc, loader: loader.loader, loaderVersion: loader.loaderVersion, memoryMb, icon })
    try {
      const gameDir = this.instances.gameDir(inst.id), ok = found.filter(p => from.has(p.f.id)), closed = found.filter(p => !from.has(p.f.id))
      await downloadAll(ok.map((p): Download => ({ ...this.from(from.get(p.f.id)!), sha1: sha1Of(p.f), size: p.f.fileLength, path: this.instances.contentPath(inst.id, p.kind, fileName(p.f)) })), step('Mods du modpack'))
      const prefix = `${(man.overrides || 'overrides').replace(/\/+$/, '')}/`
      await readZip(path, n => n.startsWith(prefix) ? safeJoin(gameDir, n.slice(prefix.length)) : null)
      await this.instances.update(inst.id, i => {
        for (const c of i.content) { const p = ok.find(p => p.kind === c.kind && p.f.fileName === c.file); if (p) Object.assign(c, this.item(p.m, p.f, p.kind), { enabled: c.enabled }) }
        i.missing = closed.map(p => this.missing(p.m, p.f, p.kind))
        i.pack = pack
      })
      await this.modrinth.recognize(inst.id).catch(() => {})
      if (pack) await recordPack(this.instances, inst.id)
      return await this.instances.get(inst.id)
    } catch (e) { await this.instances.remove(inst.id); throw e }
  }
}
