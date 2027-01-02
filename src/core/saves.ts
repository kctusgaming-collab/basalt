import { checkStop } from './cancel'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Backup, OwnedWorld, Screenshot, World } from '../shared/types'
import { fr } from '../shared/i18n'
import { isHost, type Instances } from './instances'
import { exists } from './net'
import { folderSize } from './storage'
import { readZip, safeJoin, writeZip } from './zip'

/** Lit le nom affiché du monde dans level.dat (NBT compressé), sans décoder tout le fichier. */
export function levelName(data: Buffer): string | undefined {
  const nbt = data[0] === 0x1f ? gunzipSync(data) : data
  const tag = Buffer.concat([Buffer.from([8, 0, 9]), Buffer.from('LevelName')])
  const at = nbt.indexOf(tag)
  if (at < 0) return undefined
  const start = at + tag.length
  return nbt.toString('utf8', start + 2, start + 2 + nbt.readUInt16BE(start))
}

const STAMP = / \d{4}-\d\d-\d\d \d\d-\d\d-\d\d( auto)?\.zip$/
/** Sauvegardes automatiques gardées par monde. Celles faites à la main ne sont jamais effacées. */
const KEEP = 5

/** Paper range le Nether et l'End à côté du monde, dans leurs propres dossiers. */
const SIDES = ['_nether', '_the_end']

/** Mondes, sauvegardes et captures d'écran d'une instance. */
export class Saves {
  constructor(private instances: Instances) {}
  private backups = (id: string) => join(this.instances.path(id), 'backups')

  /** Dossiers d'un monde : le sien, puis ceux de ses dimensions s'ils sont à part. */
  async folders(id: string, folder: string): Promise<string[]> {
    const sides = isHost(id) ? SIDES.map(s => folder + s) : []
    return [folder, ...(await Promise.all(sides.map(async s => await exists(this.instances.child(id, 'saves', s)) ? s : null))).filter(s => s !== null)]
  }

  async list(id: string): Promise<{ worlds: World[]; backups: Backup[] }> {
    const dir = join(this.instances.gameDir(id), 'saves'), names = await readdir(dir).catch(() => [] as string[])
    const own = isHost(id) ? names.filter(n => !SIDES.some(s => n.endsWith(s) && names.includes(n.slice(0, -s.length)))) : names
    const worlds = await Promise.all(own.map(async (folder): Promise<World | null> => {
      const level = join(dir, folder, 'level.dat')
      const info = await exists(level)
      if (!info) return null
      const icon = await readFile(join(dir, folder, 'icon.png')).catch(() => null)
      let name = folder
      try { name = levelName(await readFile(level)) || folder } catch { /* fichier abîmé : on garde le nom du dossier */ }
      return { folder, name, modified: info.mtimeMs, icon: icon ? `data:image/png;base64,${icon.toString('base64')}` : undefined }
    }))
    const backups = await Promise.all((await readdir(this.backups(id)).catch(() => [])).filter(f => f.endsWith('.zip')).map(async file => {
      const s = await stat(join(this.backups(id), file))
      return { file, world: file.replace(STAMP, ''), created: s.mtimeMs, size: s.size, auto: STAMP.exec(file)?.[1] !== undefined }
    }))
    return { worlds: worlds.filter(w => w !== null).sort((a, b) => b.modified - a.modified), backups: backups.sort((a, b) => b.created - a.created) }
  }

  /** Les mondes d'une instance, avec leur taille et leur dernière sauvegarde. */
  async overview(id: string): Promise<OwnedWorld[]> {
    const { worlds, backups } = await this.list(id)
    return Promise.all(worlds.map(async w => {
      const mine = backups.filter(b => b.world === w.folder)
      const sizes = await Promise.all((await this.folders(id, w.folder)).map(f => folderSize(this.instances.child(id, 'saves', f))))
      return { ...w, owner: id, size: sizes.reduce((a, b) => a + b, 0), saved: mine[0]?.created, copies: mine.length }
    }))
  }

  async backup(id: string, folder: string, auto = false): Promise<void> {
    const source = this.instances.child(id, 'saves', folder)
    if (!(await exists(join(source, 'level.dat')))) throw new Error('Monde introuvable')
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-')
    await writeZip(join(this.backups(id), `${folder} ${stamp}${auto ? ' auto' : ''}.zip`), (await this.folders(id, folder)).map(f => ({ name: `world${f.slice(folder.length)}`, path: this.instances.child(id, 'saves', f) })))
  }

  /** Sauvegarde les mondes joués depuis leur dernière sauvegarde automatique. */
  async autoBackup(id: string, progress: (done: number, total: number) => void = () => {}, before = Infinity): Promise<number> {
    const { worlds, backups } = await this.list(id)
    const last = (w: string) => Math.max(0, ...backups.filter(b => b.auto && b.world === w).map(b => b.created))
    const todo = worlds.filter(w => w.modified > last(w.folder) && w.modified < before)
    for (const [i, w] of todo.entries()) {
      checkStop()
      progress(i, todo.length)
      await this.backup(id, w.folder, true)
      const old = backups.filter(b => b.auto && b.world === w.folder).slice(KEEP - 1)
      for (const b of old) await rm(safeJoin(this.backups(id), b.file), { force: true })
    }
    return todo.length
  }

  /** Copie la dernière sauvegarde de chaque monde dans un autre dossier, sauf si elle y est déjà. */
  async copyBackups(id: string, dir: string): Promise<number> {
    if (!(await exists(dir))) throw new Error(`Le dossier de copie est introuvable : ${dir}`)
    const to = join(dir, 'Basalt', id), { backups } = await this.list(id)
    let copied = 0
    for (const world of new Set(backups.map(b => b.world))) {
      const { file } = backups.find(b => b.world === world)!
      if (await exists(join(to, file))) continue
      await mkdir(to, { recursive: true })
      // Copié à côté puis renommé : iCloud ou Drive n'envoie jamais un fichier à moitié écrit.
      await copyFile(join(this.backups(id), file), join(to, `${file}.part`))
      await rename(join(to, `${file}.part`), join(to, file))
      copied++
      const old = (await readdir(to)).filter(f => STAMP.exec(f)?.[1] && f.replace(STAMP, '') === world).sort().reverse().slice(KEEP)
      for (const f of old) await rm(join(to, f), { force: true })
    }
    return copied
  }

  /** Restaure à côté du monde actuel, sans jamais l'écraser. */
  async restore(id: string, file: string): Promise<string> {
    if (/[\\/]/.test(file)) throw new Error('Sauvegarde inconnue')
    const zip = safeJoin(this.backups(id), file)
    // Le nom du monde d'un serveur passe dans une commande : sans espace ni accent, il marche partout.
    const base = isHost(id) ? `${file.replace(STAMP, '').replace(/-restore.*$/, '')}-restore` : fr`${file.replace(STAMP, '')} (restauré)`
    let folder = base
    for (let n = 2; await exists(this.instances.child(id, 'saves', folder)); n++) folder = `${base}${isHost(id) ? '-' : ' '}${n}`
    const target = this.instances.child(id, 'saves', folder)
    await mkdir(target, { recursive: true })
    try { await readZip(zip, n => { const m = /^world(_nether|_the_end)?\/(.+)$/s.exec(n); return m ? safeJoin(target + (m[1] ?? ''), m[2]) : null }) }
    catch (e) { for (const s of SIDES) if (isHost(id)) await rm(target + s, { recursive: true, force: true }); await rm(target, { recursive: true, force: true }); throw e }
    return folder
  }

  async screenshots(id: string): Promise<Screenshot[]> {
    const dir = join(this.instances.gameDir(id), 'screenshots')
    const files = (await readdir(dir).catch(() => [])).filter(f => /\.png$/i.test(f))
    const all = await Promise.all(files.map(async file => { const taken = (await stat(join(dir, file))).mtimeMs, at = `${id}/${encodeURIComponent(file)}`; return { file, taken, url: `basalt://app/shot/${at}`, thumb: `basalt://app/thumb/${at}?v=${Math.round(taken)}` } }))
    return all.sort((a, b) => b.taken - a.taken)
  }
}
