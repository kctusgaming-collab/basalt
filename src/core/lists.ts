import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ContentKind, Instance, ListCheck, ListItem, ModList, ProjectVersion } from '../shared/types'
import { HttpError, lock, writeJson } from './net'

const KINDS: ContentKind[] = ['mod', 'resourcepack', 'shader']
const clean = (items: unknown): ListItem[] => {
  const seen = new Map<string, ListItem>()
  for (const x of Array.isArray(items) ? items : []) {
    if (typeof x?.projectId !== 'string' || !x.projectId || x.projectId.length > 100 || !KINDS.includes(x.kind)) continue
    seen.set(x.projectId, { projectId: x.projectId, kind: x.kind, title: String(x.title || x.projectId).slice(0, 120), icon: typeof x.icon === 'string' ? x.icon : undefined })
  }
  return [...seen.values()].slice(0, 500)
}

/** Listes de mods du joueur. Elles ne retiennent pas de version : la bonne est choisie pour chaque instance. */
export class Lists {
  constructor(private root: string) {}
  private file = () => join(this.root, 'lists.json')
  list = (): Promise<ModList[]> => readFile(this.file(), 'utf8').then(s => JSON.parse(s) as ModList[]).catch(() => [])
  async get(id: string): Promise<ModList> {
    const l = (await this.list()).find(l => l.id === id)
    if (!l) throw new Error('Liste introuvable')
    return l
  }
  private change = <T>(fn: (l: ModList[]) => [ModList[], T]) => lock(`lists:${this.root}`, async () => { const [l, r] = fn(await this.list()); await writeJson(this.file(), l); return r })
  /** Crée une liste, la renomme ou remplace son contenu. */
  save(o: { id?: string; name?: string; items?: ListItem[] }): Promise<ModList> {
    return this.change(l => {
      const now = l.find(x => x.id === o.id)
      if (o.id && !now) throw new Error('Liste introuvable')
      const name = (o.name ?? now?.name ?? '').trim().slice(0, 60)
      if (!name) throw new Error('Donne un nom à la liste')
      const next: ModList = { id: now?.id ?? randomBytes(6).toString('hex'), name, items: o.items ? clean(o.items) : now?.items ?? [] }
      return [now ? l.map(x => x === now ? next : x) : [...l, next], next]
    })
  }
  remove = (id: string) => this.change(l => [l.filter(x => x.id !== id), undefined])
}

/** Dit, pour chaque élément, s'il existe pour cette instance. */
export async function checkList(items: ListItem[], inst: Instance, versions: (i: ListItem) => Promise<ProjectVersion[]>): Promise<ListCheck> {
  const out: ListCheck = { ready: [], have: [], missing: [], failed: [] }
  const look = async (i: ListItem): Promise<keyof ListCheck> => {
    if (inst.content.some(c => c.projectId === i.projectId || `cf:${c.curse}` === i.projectId)) return 'have'
    if (inst.host ? i.kind !== 'mod' : i.kind !== 'resourcepack' && inst.loader === 'vanilla') return 'missing'
    try { return (await versions(i)).length ? 'ready' : 'missing' } catch (e) { return e instanceof HttpError && e.status === 404 ? 'missing' : 'failed' }
  }
  const found = new Array<keyof ListCheck>(items.length)
  let next = 0
  // Six à la fois : les sites refusent trop de demandes d'un coup.
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < items.length) { const n = next++; found[n] = await look(items[n]) } }))
  items.forEach((i, n) => out[found[n]].push(i))
  return out
}
