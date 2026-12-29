import { randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ContentItem, ContentKind, Instance, Loader } from '../shared/types'
import { compareVersions } from './mojang'
import { exists, lock, writeJson } from './net'
import { safeJoin } from './zip'

export const FOLDERS: Record<ContentKind, string> = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' }
const EXT: Record<ContentKind, RegExp> = { mod: /\.jar$/i, resourcepack: /\.zip$/i, shader: /\.zip$/i }

export class Instances {
  private dir: string
  constructor(root: string) { this.dir = join(root, 'instances') }

  /** Fichier ou dossier placé directement dans un sous-dossier du jeu. */
  child(id: string, folder: string, name: string): string {
    if (/[\\/]/.test(name)) throw new Error('Fichier inconnu')
    return safeJoin(join(this.gameDir(id), folder), name)
  }

  /** Dossier d'une instance. L'identifiant vient de l'interface : on le contrôle. */
  path(id: string): string {
    if (!/^[a-z0-9-]{1,60}$/.test(id)) throw new Error('Instance inconnue')
    return join(this.dir, id)
  }
  gameDir = (id: string) => join(this.path(id), 'minecraft')
  private file = (id: string) => join(this.path(id), 'instance.json')

  async list(): Promise<Instance[]> {
    const ids = await readdir(this.dir).catch(() => [] as string[])
    const all = await Promise.all(ids.map(id => this.get(id).catch(() => null)))
    return all.filter(i => i !== null).sort((a, b) => (b.lastPlayed ?? b.created) - (a.lastPlayed ?? a.created))
  }

  /** Lit l'instance et accorde sa liste de contenu avec les fichiers réellement présents. */
  async get(id: string): Promise<Instance> {
    const inst = JSON.parse(await readFile(this.file(id), 'utf8')) as Instance
    const content: ContentItem[] = []
    for (const kind of Object.keys(FOLDERS) as ContentKind[]) {
      const files = await readdir(join(this.gameDir(id), FOLDERS[kind])).catch(() => [] as string[])
      for (const f of files) {
        const file = f.replace(/\.disabled$/, '')
        if (!EXT[kind].test(file)) continue
        const known = inst.content.find(c => c.kind === kind && c.file === file)
        content.push({ title: file.replace(/\.(jar|zip)$/i, ''), ...known, file, kind, enabled: file === f })
      }
    }
    content.sort((a, b) => a.title.localeCompare(b.title))
    return { ...inst, id, content }
  }

  async create(o: { name: string; mcVersion: string; loader: Loader; loaderVersion?: string; memoryMb: number; icon?: string }): Promise<Instance> {
    const name = o.name.trim().slice(0, 60) || `Minecraft ${o.mcVersion}`
    const slug = name.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().replace(/^-|-$/g, '').slice(0, 40)
    const id = `${slug || 'instance'}-${randomBytes(3).toString('hex')}`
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
    const copy = await this.create({ name: `${name.slice(0, 50)} (copie)`, mcVersion, loader, loaderVersion, memoryMb })
    try {
      await cp(this.path(id), this.path(copy.id), { recursive: true, filter: p => p !== this.file(id) && p !== join(this.path(id), 'backups') })
      const source = JSON.parse(await readFile(this.file(id), 'utf8')) as Instance
      return await this.update(copy.id, i => {
        Object.assign(i, { ...source, id: copy.id, name: copy.name, created: copy.created, playSeconds: 0, lastPlayed: undefined })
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
    return safeJoin(join(this.gameDir(id), FOLDERS[kind]), file)
  }

  toggle = (id: string, kind: ContentKind, file: string, enabled: boolean) => this.update(id, async inst => {
    const path = this.contentPath(id, kind, file)
    if (enabled && !(await exists(path))) await rename(path + '.disabled', path)
    if (!enabled && await exists(path)) await rename(path, path + '.disabled')
    const item = inst.content.find(c => c.kind === kind && c.file === file)
    if (item) item.enabled = enabled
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
