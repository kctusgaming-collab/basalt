import { createHash, randomBytes } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { compareNumbers, fits, newer, rightLoader } from '../shared/ranges'
import type { ContentItem, ContentUpdate, GithubLink, Instance, Loader, ModrinthPage, ModSide, OwnProject, OwnVersion, ProjectVersion } from '../shared/types'
import { readMod } from './culprit'
import type { Instances } from './instances'
import { LOADER_NAMES } from './loaders'
import type { Plan } from './modrinth'
import { findJars, jarDownload, parseRepo, type RemoteJar } from './github'
import { downloadAll, exists, lock, writeJson, type Progress } from './net'
import { readZip, safeJoin, writeZip } from './zip'

/** Les projets du joueur ont un identifiant « own:… », pour ne pas les confondre avec Modrinth ou CurseForge. */
export const isOwn = (projectId: string | undefined) => !!projectId?.startsWith('own:')

/** Bibliothèques courantes que Basalt sait installer depuis Modrinth. */
export const LIBRARIES: Record<string, string> = { 'fabric-api': 'P7dR8mSH', fabric: 'P7dR8mSH', 'fabric-language-kotlin': 'Ha28R6CL', 'cloth-config': '9s6osm5g', cloth_config: '9s6osm5g', architectury: 'lhGA9TYQ' }

/** Fiche d'un projet partagé. */
interface Card { format: number; name: string; description: string; versions: { file: string; added: number }[] }
interface Meta { modId: string; name: string; description: string; number: string; loaders: Loader[]; minecraft: string[]; needs: string[]; icon?: Buffer; /** Côté où le mod tourne, quand sa fiche n'en nomme qu'un. */ side?: 'client' | 'server'; license?: string }

const list = (v: unknown): string[] => typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter(x => typeof x === 'string') : []
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''

/** Valeur d'une clé dans un morceau de TOML : 'x', "x" ou '''x'''. */
export function toml(part: string, key: string): string {
  const m = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(?:'''([\\s\\S]*?)'''|"""([\\s\\S]*?)"""|"([^"\\n]*)"|'([^'\\n]*)')`, 'm').exec(part)
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? m?.[4] ?? '').trim()
}

/** Lit la fiche d'un mod : nom, version, loader et versions de Minecraft demandées. */
export async function modMeta(path: string): Promise<Meta> {
  const file = basename(path), found: Record<string, string> = {}
  const wanted = ['fabric.mod.json', 'quilt.mod.json', 'META-INF/neoforge.mods.toml', 'META-INF/mods.toml', 'mcmod.info', 'META-INF/MANIFEST.MF']
  await readZip(path, n => wanted.includes(n) ? b => { found[n] = b.toString('utf8').replace(/^\uFEFF/, '') } : null).catch(() => { throw new Error(`${file} n'est pas un mod lisible`) })
  const meta: Meta = { modId: '', name: '', description: '', number: '', loaders: [], minecraft: [], needs: [] }
  let logo = ''
  const keep = (m: { modId?: string; name?: string; description?: string; number?: string }) => { for (const k of ['modId', 'name', 'description', 'number'] as const) meta[k] ||= m[k] ?? '' }
  // Certains mods laissent de vrais retours à la ligne dans leur JSON.
  const json = (s: string) => { try { return JSON.parse(s) } catch { try { return JSON.parse(s.replace(/[\r\n\t]+/g, ' ')) } catch { throw new Error(`La fiche de ${file} est illisible`) } } }
  if (found['fabric.mod.json']) {
    const j = json(found['fabric.mod.json']), depends = j.depends ?? {}
    meta.loaders.push('fabric')
    keep({ modId: text(j.id), name: text(j.name), description: text(j.description), number: text(j.version) })
    meta.minecraft = list(depends.minecraft)
    meta.license = text(Array.isArray(j.license) ? j.license[0] : j.license) || undefined
    if (j.environment === 'client' || j.environment === 'server') meta.side = j.environment
    meta.needs = Object.keys(depends).map(k => /^fabric-.+-v\d+$/.test(k) ? 'fabric-api' : k)
    logo ||= text(typeof j.icon === 'object' && j.icon ? Object.values(j.icon).at(-1) : j.icon)
  }
  if (found['quilt.mod.json']) {
    const q = json(found['quilt.mod.json']).quilt_loader ?? {}, depends = (Array.isArray(q.depends) ? q.depends : []).map((d: unknown) => typeof d === 'string' ? { id: d } : d) as { id?: string; versions?: unknown }[]
    meta.loaders.push('quilt')
    keep({ modId: text(q.id), name: text(q.metadata?.name), description: text(q.metadata?.description), number: text(q.version) })
    if (!meta.minecraft.length) meta.minecraft = list(depends.find(d => d.id === 'minecraft')?.versions)
    logo ||= text(q.metadata?.icon)
  }
  for (const [name, loader] of [['META-INF/neoforge.mods.toml', 'neoforge'], ['META-INF/mods.toml', 'forge']] as const) {
    if (!found[name]) continue
    const parts = found[name].split(/^[ \t]*(?=\[\[)/m), mod = parts.find(p => /^\[\[mods\]\]/.test(p)) ?? '', depends = parts.filter(p => /^\[\[dependencies/.test(p))
    // NeoForge utilisait encore mods.toml jusqu'en 1.20.4.
    const real = loader === 'forge' && depends.some(p => toml(p, 'modId') === 'neoforge') ? 'neoforge' : loader
    if (!meta.loaders.includes(real)) meta.loaders.push(real)
    keep({ modId: toml(mod, 'modId'), name: toml(mod, 'displayName'), description: toml(mod, 'description'), number: toml(mod, 'version').includes('${') ? '' : toml(mod, 'version') })
    meta.license ||= toml(parts[0], 'license') || undefined
    const range = toml(depends.find(p => toml(p, 'modId') === 'minecraft') ?? '', 'versionRange')
    if (range && !meta.minecraft.length) meta.minecraft = [range]
    logo ||= toml(mod, 'logoFile') || toml(parts[0], 'logoFile')
  }
  if (!meta.loaders.length && found['mcmod.info']) {
    const j = json(found['mcmod.info']), m = (Array.isArray(j) ? j : j.modList)?.[0] ?? {}
    meta.loaders.push('forge')
    keep({ modId: text(m.modid), name: text(m.name), description: text(m.description), number: text(m.version) })
    if (/^\d/.test(text(m.mcversion))) meta.minecraft = [text(m.mcversion)]
  }
  if (!meta.loaders.length || !meta.modId) throw new Error(`${file} n'est pas un mod Fabric, Quilt, Forge ou NeoForge`)
  if (!meta.number || meta.number.includes('${')) meta.number = /^Implementation-Version:\s*(\S+)/m.exec(found['META-INF/MANIFEST.MF'] ?? '')?.[1] ?? /\d+(?:\.\d+)+[\w.+-]*(?=\.jar$)/i.exec(file)?.[0] ?? '1.0.0'
  meta.name ||= meta.modId
  logo = logo.replace(/^\.?\//, '')
  if (logo) await readZip(path, n => n === logo ? b => { meta.icon = b } : null)
  return meta
}

/** Au premier lien, un vieux dépôt peut avoir des dizaines de fichiers : les plus récents suffisent. */
const MAX_JARS = 30

/** Mods du joueur : un projet par mod, avec toutes ses versions. */
export class Projects {
  /** `icon` transforme une image en PNG carré, ou renvoie null si elle est illisible. */
  constructor(private root: string, private instances: Instances, private icon: (image: Buffer) => Buffer | null = () => null) {}

  private dir(id: string): string {
    if (!/^own:[0-9a-f]{12}$/.test(id)) throw new Error('Projet inconnu')
    return join(this.root, 'projects', id.slice(4))
  }
  private file = (id: string) => join(this.dir(id), 'project.json')
  iconPath = (id: string) => join(this.dir(id), 'icon.png')
  jar(id: string, versionId: string): string {
    if (!/^[0-9a-f]{12}$/.test(versionId)) throw new Error('Version inconnue')
    return join(this.dir(id), 'versions', `${versionId}.jar`)
  }

  get = async (id: string): Promise<OwnProject> => JSON.parse(await readFile(this.file(id), 'utf8').catch(() => { throw new Error('Projet inconnu') }))
  async list(): Promise<OwnProject[]> {
    const ids = await readdir(join(this.root, 'projects')).catch(() => [] as string[])
    return (await Promise.all(ids.map(i => Promise.resolve().then(() => this.get(`own:${i}`)).catch(() => null)))).filter(p => p !== null).sort((a, b) => a.name.localeCompare(b.name))
  }
  private change = (id: string, fn: (p: OwnProject) => void | Promise<void>) => lock(`project:${this.dir(id)}`, async () => {
    const p = await this.get(id)
    await fn(p)
    await writeJson(this.file(id), p)
    return p
  })

  async create(o: { name: string; description?: string }): Promise<OwnProject> {
    const p: OwnProject = { id: `own:${randomBytes(6).toString('hex')}`, name: o.name.trim().slice(0, 60) || 'Mod', description: o.description?.trim().slice(0, 500) ?? '', created: Date.now(), versions: [] }
    await mkdir(this.dir(p.id), { recursive: true })
    await writeJson(this.file(p.id), p)
    return p
  }

  /** Ajoute des fichiers .jar. Sans projet, chaque mod rejoint le sien, créé au besoin d'après sa fiche. */
  async add(paths: string[], id?: string, dates?: Map<string, number>): Promise<{ id: string; added: number }> {
    const jars = paths.filter(p => /\.jar$/i.test(p)), real = jars.filter(p => !/-(sources|javadoc|dev)\.jar$/i.test(p))
    if (!real.length) throw new Error('Choisis des fichiers .jar : ce sont eux qui contiennent les mods')
    // Tout est lu avant d'écrire : un fichier refusé n'en laisse pas la moitié.
    const mods = await Promise.all(real.map(async path => ({ path, meta: await modMeta(path), data: await readFile(path) })))
    if (id) {
      const known = (await this.get(id)).modId ?? mods[0].meta.modId, other = mods.find(m => m.meta.modId !== known)
      if (other) throw new Error(`${basename(other.path)} contient un autre mod (${other.meta.name}). Crée-lui son propre projet.`)
    }
    let last = id ?? '', added = 0
    for (const { path, meta, data } of mods) {
      const target = id ?? (await this.list()).find(p => p.modId === meta.modId)?.id ?? (await this.create(meta)).id
      const v: OwnVersion = { id: createHash('sha1').update(data).digest('hex').slice(0, 12), number: meta.number, file: basename(path), loaders: meta.loaders, minecraft: meta.minecraft, needs: [...new Set(meta.needs.filter(n => n in LIBRARIES))], size: data.length, added: Math.min(Date.now(), dates?.get(path) ?? Infinity) }
      last = target
      await this.change(target, async p => {
        p.modId ??= meta.modId
        p.description ||= meta.description.slice(0, 500)
        // Même numéro, mêmes loaders, même Minecraft : c'est une nouvelle compilation, elle remplace l'ancienne.
        const key = (x: OwnVersion) => JSON.stringify([x.number, x.loaders, x.minecraft])
        const twin = p.versions.find(x => x.id === v.id)
        if (twin?.published) v.published = twin.published
        // Un projet reçu ne remplace pas une compilation plus récente.
        if (dates && p.versions.some(x => x.id === v.id || (key(x) === key(v) && x.added >= v.added))) return
        added++
        await mkdir(join(this.dir(target), 'versions'), { recursive: true })
        await writeFile(this.jar(target, v.id), data)
        for (const old of p.versions.filter(x => x.id !== v.id && key(x) === key(v))) await rm(this.jar(target, old.id), { force: true })
        p.versions = [v, ...p.versions.filter(x => x.id !== v.id && key(x) !== key(v))].sort((a, b) => compareNumbers(b.number, a.number) || b.added - a.added)
      })
      if (meta.icon && !(await this.get(target)).icon) await this.setIcon(target, meta.icon).catch(() => {})
    }
    return { id: last, added }
  }

  /** Relie un projet à un dépôt, et prend ses versions. Sans projet, celui du mod trouvé sert, créé au besoin. */
  async link(raw: string, id?: string, token = '', progress?: Progress): Promise<{ id: string; added: number }> {
    const repo = parseRepo(raw)
    if (!repo) throw new Error("Colle l'adresse du dépôt, par exemple https://github.com/nom/mon-mod")
    const jars = await findJars(repo, token), before = id ? (await this.get(id)).github : undefined
    let created: string | undefined
    if (!id) {
      const meta = await this.fetch(jars.slice(0, 5), token, async l => l[0]?.meta, undefined, 1)
      if (!meta) throw new Error(`Basalt n'a trouvé aucun mod dans ${repo}. Mets-y tes fichiers .jar, dans une Release ou dans un dossier.`)
      id = (await this.list()).find(p => p.modId === meta.modId)?.id ?? (created = (await this.create(meta)).id)
    }
    await this.change(id, p => { p.github = { repo, seen: [], auto: p.github?.auto } })
    try {
      const added = await this.follow(id, token, progress, jars)
      if (!(await this.get(id)).versions.length) throw new Error(`Basalt n'a trouvé aucun mod dans ${repo}. Mets-y tes fichiers .jar, dans une Release ou dans un dossier.`)
      return { id, added }
    } catch (e) {
      if (created) await this.remove(created); else await this.change(id, p => { p.github = before })
      throw e
    }
  }
  /** Télécharge des .jar à part, lit leur fiche et les confie à `use`. Ceux qui ne sont pas des mods sont laissés de côté. */
  private async fetch<T>(jars: RemoteJar[], token: string, use: (l: { jar: RemoteJar; path: string; meta: Meta }[]) => Promise<T>, progress?: Progress, enough = Infinity): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'basalt-')), good: { jar: RemoteJar; path: string; meta: Meta }[] = []
    try {
      const at = (n: number) => safeJoin(dir, `${n}/${jars[n].name}`), step = enough === 1 ? 1 : jars.length
      for (let n = 0; n < jars.length && good.length < enough; n += step) {
        await downloadAll(jars.slice(n, n + step).map((j, k) => jarDownload(j, at(n + k), token)), progress, 6)
        for (let k = n; k < Math.min(n + step, jars.length); k++) { const meta = await modMeta(at(k)).catch(() => null); if (meta) good.push({ jar: jars[k], path: at(k), meta }) }
      }
      return await use(good)
    } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }) }
  }
  /** Prend les nouvelles versions du dépôt. Renvoie leur nombre. */
  follow = (id: string, token = '', progress?: Progress, found?: RemoteJar[]): Promise<number> => lock(`github:${this.dir(id)}`, async () => {
    const { github, modId } = await this.get(id)
    if (!github) return 0
    const save = (o: Partial<GithubLink>) => this.change(id, p => { if (p.github?.repo === github.repo) Object.assign(p.github, { checked: Date.now(), problem: undefined }, o) })
    try {
      const jars = found ?? await findJars(github.repo, token), seen = new Set(github.seen)
      const added = await this.fetch(jars.filter(j => !seen.has(j.key)).slice(0, MAX_JARS), token, async l => {
        // Un dépôt peut contenir plusieurs mods : seul celui du projet compte.
        const mine = l.filter(x => x.meta.modId === (modId ?? l[0].meta.modId)).reverse()
        if (!mine.length) return 0
        const old = new Set((await this.get(id)).versions.map(v => v.id)), dates = new Map(mine.flatMap(x => x.jar.date ? [[x.path, x.jar.date] as const] : []))
        await this.add(mine.map(x => x.path), id, dates.size ? dates : undefined)
        return (await this.get(id)).versions.filter(v => !old.has(v.id)).length
      }, progress)
      await save({ seen: jars.map(j => j.key) })
      return added
    } catch (e) { await save({ problem: (e as Error).message }); throw e }
  })
  unlink = (id: string) => this.change(id, p => { p.github = undefined })

  /** Retient la page Modrinth que le joueur vient de créer. */
  paged = (id: string, page: ModrinthPage, side: ModSide) => this.change(id, p => { p.modrinth = page; p.side = side })
  /** Retient la page Modrinth du projet, et l'adresse de la version qui vient d'y être publiée. */
  published = (id: string, versionId: string, page: ModrinthPage, url: string) => this.change(id, p => { p.modrinth = page; const v = p.versions.find(v => v.id === versionId); if (v) v.published = url })

  /** Écrit un fichier .basalt : la fiche du projet, son icône et les versions choisies. */
  async share(id: string, versions: string[], out: string): Promise<void> {
    const p = await this.get(id), chosen = p.versions.filter(v => versions.includes(v.id))
    if (!chosen.length) throw new Error('Choisis au moins une version à partager')
    const card: Card = { format: 1, name: p.name, description: p.description, versions: chosen.map(v => ({ file: `versions/${v.id}/${v.file}`, added: v.added })) }
    await writeZip(out, [{ name: 'projet.json', data: Buffer.from(JSON.stringify(card)) }, ...(p.icon ? [{ name: 'icon.png', path: this.iconPath(id) }] : []), ...chosen.map((v, n) => ({ name: card.versions[n].file, path: this.jar(id, v.id) }))])
  }

  /** Fiche d'un fichier .basalt, sans rien installer. */
  async peek(path: string): Promise<Card> {
    let raw = ''
    await readZip(path, n => n === 'projet.json' ? b => { raw = b.toString('utf8') } : null).catch(() => {})
    try {
      const c = JSON.parse(raw), versions = (c.versions as Card['versions']).map(v => ({ file: String(v.file), added: Number(v.added) || Date.now() })).filter(v => /^versions\/[0-9a-f]{12}\/[^/\\]+\.jar$/i.test(v.file))
      if (!versions.length) throw new Error()
      if (c.format > 1) throw new RangeError()
      return { format: 1, name: String(c.name).trim().slice(0, 60) || 'Mod', description: String(c.description ?? '').slice(0, 500), versions }
    } catch (e) { throw new Error(e instanceof RangeError ? 'Ce projet vient d\'une version plus récente de Basalt. Mets Basalt à jour.' : `${basename(path)} n'est pas un projet Basalt`) }
  }

  /** Ajoute un projet partagé. S'il est déjà là, seules ses nouvelles versions arrivent. */
  async receive(path: string): Promise<{ id: string; added: number }> {
    const card = await this.peek(path), dir = await mkdtemp(join(tmpdir(), 'basalt-')), jars = new Map(card.versions.map(v => [safeJoin(dir, v.file), v.added])), names = new Set(card.versions.map(v => v.file))
    let icon: Buffer | undefined, created: string | undefined
    try {
      await readZip(path, n => names.has(n) ? safeJoin(dir, n) : n === 'icon.png' ? b => { icon = b } : null)
      const paths: string[] = []
      for (const j of jars.keys()) if (await exists(j)) paths.push(j)
      if (!paths.length) throw new Error(`${basename(path)} n'est pas un projet Basalt`)
      // On se fie au mod lui-même, pas à ce qu'annonce la fiche.
      const { modId } = await modMeta(paths[0]), known = (await this.list()).find(p => p.modId === modId)
      const id = known?.id ?? (created = (await this.create(card)).id)
      if (created && icon) await this.setIcon(id, icon).catch(() => {})
      return await this.add(paths, id, jars)
    } catch (e) { if (created) await this.remove(created); throw e }
    finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }) }
  }

  async setIcon(id: string, image: Buffer): Promise<void> {
    const png = this.icon(image)
    if (!png) throw new Error('Image illisible')
    await writeFile(this.iconPath(id), png)
    const { icon } = await this.change(id, p => { p.icon = `basalt://app/project/${encodeURIComponent(id)}?v=${Date.now()}` })
    await this.installed(id, c => { c.icon = icon })
  }
  async update(id: string, o: { name?: string; description?: string; auto?: boolean }): Promise<void> {
    const { name } = await this.change(id, p => { p.name = o.name?.trim().slice(0, 60) || p.name; p.description = o.description?.trim().slice(0, 500) ?? p.description; if (p.github && o.auto !== undefined) p.github.auto = o.auto })
    await this.installed(id, c => { c.title = name })
  }
  private async installed(id: string, fn: (c: ContentItem) => void): Promise<void> {
    for (const i of await this.instances.list()) if (i.content.some(c => c.projectId === id)) await this.instances.update(i.id, x => { x.content.filter(c => c.projectId === id).forEach(fn) })
  }
  /** Le projet part ; les mods déjà installés restent dans les instances, comme de simples fichiers. */
  async remove(id: string): Promise<void> {
    const dir = this.dir(id)
    await this.installed(id, c => { c.projectId = c.versionId = c.icon = undefined })
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  async removeVersion(id: string, versionId: string): Promise<void> {
    const path = this.jar(id, versionId)
    await this.change(id, p => { p.versions = p.versions.filter(v => v.id !== versionId) })
    await rm(path, { force: true })
  }

  async versions(id: string, mc?: string, loader?: Loader): Promise<ProjectVersion[]> {
    return (await this.get(id)).versions.filter(v => !mc || !loader || fits(v, { mcVersion: mc, loader }))
      .map(v => ({ id: v.id, name: v.number, number: v.number, type: 'release', date: new Date(v.added).toISOString(), gameVersions: v.minecraft, loaders: v.loaders }))
  }

  private item = (p: OwnProject, v: OwnVersion): ContentItem => ({ kind: 'mod', file: v.file, enabled: true, title: p.name, icon: p.icon, projectId: p.id, versionId: v.id, versionName: v.number })

  /** Installe une version. Renvoie son titre et les bibliothèques Modrinth qui manquent. */
  async install(instanceId: string, id: string, versionId?: string): Promise<{ title: string; needs: string[] }> {
    const p = await this.get(id), inst = await this.instances.get(instanceId)
    const v = versionId ? p.versions.find(v => v.id === versionId) : p.versions.find(v => fits(v, inst))
    if (!v) throw new Error(versionId ? 'Version inconnue' : `${p.name} n'a pas de version pour ${inst.name}`)
    if (!rightLoader(v, inst)) throw new Error(`Cette version est faite pour ${v.loaders.map(l => LOADER_NAMES[l as keyof typeof LOADER_NAMES] ?? l).join(', ')}`)
    // Le même mod, déposé à la main auparavant, empêcherait le jeu de démarrer : on le désactive.
    const twins = new Set<string>()
    for (const c of inst.content) if (c.kind === 'mod' && c.enabled && !c.projectId && c.file !== v.file) {
      const { ids } = await readMod(this.instances.contentPath(instanceId, 'mod', c.file)).catch(() => ({ ids: [] as string[] }))
      if (p.modId && ids.includes(p.modId)) twins.add(c.file)
    }
    await this.instances.update(instanceId, async i => {
      const target = this.instances.contentPath(instanceId, 'mod', v.file)
      // Copié à côté puis renommé : une copie ratée ne casse pas le mod en place.
      await mkdir(join(target, '..'), { recursive: true })
      await cp(this.jar(id, v.id), `${target}.part`)
      for (const old of i.content.filter(c => c.projectId === id || (c.kind === 'mod' && c.file === v.file))) await this.instances.deleteFile(instanceId, old.kind, old.file)
      await rename(`${target}.part`, target)
      for (const c of i.content) if (c.kind === 'mod' && twins.has(c.file)) {
        const path = this.instances.contentPath(instanceId, 'mod', c.file)
        if (await exists(path)) await rename(path, `${path}.disabled`)
        c.enabled = false
      }
      i.content = [...i.content.filter(c => c.projectId !== id && !(c.kind === 'mod' && c.file === v.file)), this.item(p, v)]
    })
    return { title: p.name, needs: this.missing(inst, v) }
  }
  private missing = (inst: Instance, v: OwnVersion) => [...new Set(v.needs.map(n => LIBRARIES[n]))]
    .filter(n => !inst.content.some(c => c.projectId === n || (n === 'P7dR8mSH' && /^fabric-api-/i.test(c.file))))

  private mine = async (inst: Instance) => { const all = await this.list(); return inst.content.flatMap(c => { const p = isOwn(c.projectId) && all.find(p => p.id === c.projectId); return p ? [{ c, p }] : [] }) }
  private planFor = (inst: Instance, c: ContentItem, p: OwnProject, v: OwnVersion): Plan => ({
    update: { kind: 'mod', file: c.file, title: p.name, from: c.versionName ?? '', to: v.number, versionId: `${p.id}:${v.id}` }, url: '', local: this.jar(p.id, v.id), hash: {}, size: v.size, item: this.item(p, v), needs: this.missing(inst, v),
  })

  async checkUpdates(instanceId: string): Promise<ContentUpdate[]> {
    const inst = await this.instances.get(instanceId)
    return (await this.mine(inst)).flatMap(({ c, p }) => { const v = newer(p, inst, c.versionId, c.versionName); return v ? [this.planFor(inst, c, p, v).update] : [] })
  }
  async plan(instanceId: string, updates: ContentUpdate[]): Promise<Plan[]> {
    const inst = await this.instances.get(instanceId), mine = await this.mine(inst)
    return updates.flatMap(u => {
      const m = mine.find(m => m.c.file === u.file), v = m?.p.versions.find(v => `${m.p.id}:${v.id}` === u.versionId)
      return m && v ? [this.planFor(inst, m.c, m.p, v)] : []
    })
  }
  /** Ce que deviennent les mods du joueur quand l'instance change de version. */
  async planMove(inst: Instance, mcVersion: string, loader: Loader): Promise<{ plans: Plan[]; off: ContentItem[] }> {
    const plans: Plan[] = [], off: ContentItem[] = [], to = { mcVersion, loader }
    for (const c of inst.content.filter(c => isOwn(c.projectId))) {
      const p = await this.get(c.projectId!).catch(() => null), now = p?.versions.find(v => v.id === c.versionId)
      if (now && fits(now, to)) continue
      const v = p?.versions.find(v => fits(v, to))
      if (p && v) plans.push(this.planFor(inst, c, p, v)); else off.push(c)
    }
    return { plans, off }
  }
}
