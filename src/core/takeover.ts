import { randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { exists, type Progress } from './net'

/** Le reste (Java, fichiers du jeu, caches) se télécharge de nouveau. */
const FOLDERS = ['instances', 'hosted', 'projects', 'skins'], FILES = ['servers.json', 'sessions.json', 'lists.json', 'options.json']
const children = (dir: string) => readdir(dir).catch(() => [] as string[])
const count = async (root: string) => (await children(join(root, 'instances'))).length + (await children(join(root, 'hosted'))).length

/** Nombre d'instances et de serveurs laissés par l'autre version de Basalt, ou 0 si celle-ci a déjà les siens. */
export const leftBehind = async (from: string, to: string) => await count(to) ? 0 : count(from)

/** Copie tout ce que le joueur a fait dans l'autre version, sans rien y changer. Renvoie ses réglages. */
export async function takeOver(from: string, to: string, progress: Progress): Promise<object> {
  const list = (await Promise.all(FOLDERS.map(async f => (await children(join(from, f))).map(n => join(f, n))))).flat()
  for (const f of FILES) if (await exists(join(from, f))) list.push(f)
  const work = join(to, 'tmp', randomBytes(6).toString('hex'))
  try {
    let done = 0
    progress(0, list.length)
    // Rien n'apparaît avant la fin : une copie coupée ne laisse pas de monde à moitié copié.
    for (const p of list) {
      await mkdir(dirname(join(work, p)), { recursive: true })
      await cp(join(from, p), join(work, p), { recursive: true, preserveTimestamps: true, filter: s => basename(s) !== 'basalt.pid' })
      progress(++done, list.length)
    }
    for (const p of list) {
      if (await exists(join(to, p))) continue
      await mkdir(dirname(join(to, p)), { recursive: true })
      await rename(join(work, p), join(to, p))
    }
  } finally { await rm(work, { recursive: true, force: true }) }
  return readFile(join(from, 'settings.json'), 'utf8').then(s => { const v: unknown = JSON.parse(s); return v && typeof v === 'object' ? v : {} }).catch(() => ({}))
}
