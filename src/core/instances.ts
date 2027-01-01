import { randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Change, ContentItem, ContentKind, HostInfo, Instance, Loader } from '../shared/types'
import { fr } from '../shared/i18n'
import { compareVersions } from './mojang'
import { exists, lock, writeJson } from './net'
import { rollback } from './packs'
import { safeJoin } from './zip'

export const FOLDERS: Record<ContentKind, string> = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' }
const EXT: Record<ContentKind, RegExp> = { mod: /\.jar$/i, resourcepack: /\.zip$/i, shader: /\.zip$/i }

/** Début de l'identifiant d'un serveur. Celui d'une instance ne contient jamais deux tirets de suite. */
const HOST = 's--'
export const isHost = (id: string) => id.startsWith(HOST)

/** Nombre de mises à jour que l'on peut annuler. */
const HISTORY = 5

export class Instances {
  /** Serveurs Paper : leurs « mods » sont des plugins, rangés dans le dossier qu'ils attendent. */
  private plugins = new Set<string>()
  private dir: string
  private hosted: string
  constructor(root: string) { this.dir = join(root, 'instances'); this.hosted = join(root, 'hosted') }

  /** Fichier ou dossier placé directement dans un sous-dossier du jeu. */
  child(id: string, folder: string, name: string): string {
    if (/[\\/]/.test(name)) throw new Error('Fichier inconnu')
    return safeJoin(join(this.gameDir(id), folder), name)
  }

  /** Dossier d'une instance. L'identifiant vient de l'interface : on le contrôle. */
  path(id: string): string {
    if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error('Instance inconnue')
    return join(isHost(id) ? this.hosted : this.dir, id)
  }
  folder = (id: string, kind: ContentKind) => kind === 'mod' && this.plugins.has(id) ? 'plugins' : FOLDERS[kind]
  gameDir = (id: string) => join(this.path(id), 'minecraft')
  private file = (id: string) => join(this.path(id), 'instance.json')

  list = () => this.read(this.dir)
  /** Serveurs du joueur : ils se rangent à part, mais leurs mods et leurs mondes se gèrent comme ceux d'une instance. */
  hosts = async () => (await this.read(this.hosted)).filter(i => i.host).sort((a, b) => a.created - b.created)
  private async read(dir: string): Promise<Instance[]> {
    const ids = await readdir(dir).catch(() => [] as string[])
    const all = await Promise.all(ids.map(id => this.get(id).catch(() => null)))
    return all.filter(i => i !== null).sort((a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created))
  }

  /** Lit l'instance et accorde sa liste de contenu avec les fichiers réellement présents. */
  async get(id: string): Promise<Instance> {
    const inst = JSON.parse(await readFile(this.file(id), 'utf8')) as Instance
    if (inst.loader === 'paper') this.plugins.add(id); else this.plugins.delete(id)
    const content: ContentItem[] = []
    for (const kind of Object.keys(FOLDERS) as ContentKind[]) {
      const files = await readdir(join(this.gameDir(id), this.folder(id, kind))).catch(() => [] as string[])
      for (const f of files) {
        const file = f.replace(/\.disabled$/, '')
        if (!EXT[kind].test(file)) continue
        const known = inst.content.find(c => c.kind === kind && c.file === file)
        content.push({ title: file.replace(/\.(jar|zip)$/i, ''), ...known, file, kind, enabled: file === f })
      }
    }
    content.sort((a, b) => a.title.localeCompare(b.title))
    // Un fichier manquant disparaît de la liste dès que le joueur l'a ajouté.
    const missing = inst.missing?.filter(m => !content.some(c => c.kind === m.kind && c.file === m.file))
    return { ...inst, id, content, missing: missing?.length ? missing : undefined }
  }

  async create(o: { name: string; mcVersion: string; loader: Loader; loaderVersion?: string; memoryMb: number; icon?: string; host?: HostInfo }): Promise<Instance> {
    const name = o.name.trim().slice(0, 60) || `Minecraft ${o.mcVersion}`
    const slug = name.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '').slice(0, 40)
    const id = `${o.host ? HOST : ''}${slug || 'instance'}-${randomBytes(3).toString('hex')}`
    const inst: Instance = { ...o, id, name, jvmArgs: '', created: Date.now(), playSeconds: 0, content: [] }
    await mkdir(this.gameDir(id), { recursive: true })
    await writeJson(this.file(id), inst)
    return inst
  }

  /** Reprend les réglages de Minecraft de l'instance jouée en dernier, sans jamais partir d'une version plus récente. */
  async copyOptions(id: string): Promise<void> {
    const { mcVersion } = await this.get(id)
    for (const other of await this.list()) {
      if (other.id === id || compareVersions(other.mcVersion, mcVersion) > 0) continue
      const text = await readFile(join(this.gameDir(other.id), 'options.txt'), 'utf8').catch(() => null)
      if (text === null) continue
      // Les packs de textures et le dernier serveur restent propres à chaque instance.
      const kept = text.split(/\r?\n/).filter(l => !/^(resourcePacks|incompatibleResourcePacks|lastServer):/.test(l))
      await writeFile(join(this.gameDir(id), 'options.txt'), kept.join('\n'))
      return
    }
  }

  async duplicate(id: string): Promise<Instance> {
    const { name, mcVersion, loader, loaderVersion, memoryMb } = await this.get(id)
    const copy = await this.create({ name: fr`${name.slice(0, 50)} (copie)`, mcVersion, loader, loaderVersion, memoryMb })
    try {
      await cp(this.path(id), this.path(copy.id), { recursive: true, filter: p => ![this.file(id), join(this.path(id), 'backups'), join(this.path(id), 'history'), join(this.path(id), 'next.basalt'), join(this.path(id), 'thumbs')].includes(p) })
      const source = JSON.parse(await readFile(this.file(id), 'utf8')) as Instance
      return await this.update(copy.id, i => {
        Object.assign(i, { ...source, id: copy.id, name: copy.name, created: copy.created, playSeconds: 0, lastPlayed: undefined, history: undefined, official: undefined, share: undefined, follow: undefined })
        if (i.art?.image) i.art.image = i.art.image.replace(`/${id}`, `/${copy.id}`)
        if (i.icon?.startsWith('basalt:')) i.icon = i.icon.replace(`/${id}`, `/${copy.id}`)
      })
    } catch (e) { await this.remove(copy.id); throw e }
  }

  update(id: string, change: (i: Instance) => void | Promise<void>): Promise<Instance> {
    return lock(`instance:${this.path(id)}`, async () => {
      const inst = await this.get(id)
      await change(inst)
      await writeJson(this.file(id), inst)
      return inst
    })
  }

  remove = (id: string) => lock(`instance:${this.path(id)}`, () => rm(this.path(id), { recursive: true, force: true, maxRetries: 3 }))

  contentPath = (id: string, kind: ContentKind, file: string) => {
    if (!FOLDERS[kind] || /[\\/]/.test(file)) throw new Error('Fichier inconnu')
    return safeJoin(join(this.gameDir(id), this.folder(id, kind)), file)
  }

  /** Remplace des fichiers déjà téléchargés dans `staging` (nommés 0, 1, 2…), en gardant les anciens pour pouvoir annuler. */
  replace = (id: string, staging: string, plans: { old: ContentItem; item: ContentItem }[]) => this.update(id, async inst => {
    const change: Change = { id: randomBytes(6).toString('hex'), at: Date.now(), items: [] }
    const keep = join(this.path(id), 'history', change.id)
    await mkdir(keep, { recursive: true })
    for (const [i, { old: o, item }] of plans.entries()) {
      const old = inst.content.find(c => c.kind === o.kind && c.file === o.file)
      if (!old) continue
      const from = this.contentPath(id, old.kind, old.file), target = this.contentPath(id, item.kind, item.file)
      await rename(old.enabled ? from : from + '.disabled', join(keep, String(change.items.length)))
      await rename(join(staging, String(i)), old.enabled ? target : target + '.disabled')
      change.items.push({ old: { ...old }, file: item.file })
      Object.assign(old, item, { enabled: old.enabled })
    }
    await this.pushHistory(inst, change)
  })

  /** Ajoute une étape à annuler, et oublie la plus ancienne. */
  async pushHistory(inst: Instance, change: Change) {
    const all = [change, ...inst.history ?? []]
    for (const h of all.slice(HISTORY)) await rm(join(this.path(inst.id), 'history', h.id), { recursive: true, force: true })
    inst.history = all.slice(0, HISTORY)
  }

  /** Remet les fichiers d'avant la dernière mise à jour, avec leur état activé ou non. */
  async undo(id: string): Promise<string[]> {
    const titles: string[] = []
    await this.update(id, async inst => {
      const change = inst.history?.[0]
      if (!change) throw new Error('Aucune mise à jour à annuler')
      const keep = join(this.path(id), 'history', change.id)
      if (change.pack) { await rollback(this, inst, change); titles.push(change.pack.version ? change.pack.title : `${change.pack.title} ${inst.pack?.versionName ?? ''}`.trim()) }
      for (const [i, { old, file }] of change.items.entries()) {
        const now = inst.content.find(c => c.kind === old.kind && c.file === file)
        // Supprimé depuis par le joueur : on ne le fait pas revenir.
        if (!now || !(await exists(join(keep, String(i))))) continue
        await this.deleteFile(id, old.kind, file)
        const target = this.contentPath(id, old.kind, old.file)
        await rename(join(keep, String(i)), old.enabled ? target : target + '.disabled')
        inst.content = [...inst.content.filter(c => c !== now), old]
        titles.push(old.title)
      }
      inst.history = inst.history!.slice(1)
      await rm(keep, { recursive: true, force: true })
    })
    return titles
  }

  toggle = (id: string, kind: ContentKind, file: string, enabled: boolean) => this.update(id, async inst => {
    const path = this.contentPath(id, kind, file)
    if (enabled && !(await exists(path))) await rename(path + '.disabled', path)
    if (!enabled && await exists(path)) await rename(path, path + '.disabled')
    const item = inst.content.find(c => c.kind === kind && c.file === file)
    if (item) item.enabled = enabled
  })

  /** Parmi ces mods, active ceux de `on` et désactive les autres. */
  setMods = (id: string, files: string[], on: Set<string>) => this.update(id, async inst => {
    for (const c of inst.content) {
      if (c.kind !== 'mod' || !files.includes(c.file) || c.enabled === on.has(c.file)) continue
      const path = this.contentPath(id, 'mod', c.file)
      await rename(c.enabled ? path : path + '.disabled', c.enabled ? path + '.disabled' : path)
      c.enabled = !c.enabled
    }
  })

  async deleteFile(id: string, kind: ContentKind, file: string) {
    const path = this.contentPath(id, kind, file)
    await rm(path, { force: true })
    await rm(path + '.disabled', { force: true })
  }
  removeContent = (id: string, kind: ContentKind, file: string) => this.update(id, async inst => {
    await this.deleteFile(id, kind, file)
    inst.content = inst.content.filter(c => !(c.kind === kind && c.file === file))
  })
}
