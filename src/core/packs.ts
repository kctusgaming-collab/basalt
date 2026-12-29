import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Change, ContentItem, Instance } from '../shared/types'
import { FOLDERS, type Instances } from './instances'
import { exists, writeJson } from './net'
import { safeJoin } from './zip'

/** Fichiers posés par un modpack, avec leur empreinte : c'est ce qui permet de voir ce que le joueur a changé. */
interface Record_ { files: Record<string, string>; projects: Record<string, string> }

const sha1 = async (path: string) => { const h = createHash('sha1'); for await (const c of createReadStream(path)) h.update(c); return h.digest('hex') }
const listing = (instances: Instances, id: string) => join(instances.path(id), 'pack.json')
const relOf = (c: ContentItem) => `${FOLDERS[c.kind]}/${c.file}`
const isContent = (rel: string) => Object.values(FOLDERS).some(f => rel.startsWith(`${f}/`) && !rel.slice(f.length + 1).includes('/'))

async function tree(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = []
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...await tree(dir, p))
    else if (e.isFile()) out.push(p)
  }
  return out
}

/** À faire juste après l'installation d'un modpack, avant que le joueur n'y touche. */
export async function recordPack(instances: Instances, id: string): Promise<void> {
  const dir = instances.gameDir(id), files: Record<string, string> = {}
  for (const rel of await tree(dir)) files[rel] = await sha1(join(dir, rel))
  const { content } = await instances.get(id)
  await writeJson(listing(instances, id), { files, projects: Object.fromEntries(content.flatMap(c => c.projectId ? [[relOf(c), c.projectId]] : [])) } satisfies Record_)
}
export const packFiles = (instances: Instances, id: string): Promise<Record_> =>
  readFile(listing(instances, id), 'utf8').then(s => JSON.parse(s) as Record_, () => ({ files: {}, projects: {} }))

/** Remet tout comme avant la mise à jour du modpack. */
export async function rollback(instances: Instances, inst: Instance, change: Change): Promise<void> {
  const p = change.pack!, dir = instances.gameDir(inst.id), keep = join(instances.path(inst.id), 'history', change.id)
  // Un mod posé par le changement a pu être activé ou désactivé depuis.
  for (const rel of p.added) for (const name of isContent(rel) ? [rel.replace(/\.disabled$/, ''), `${rel.replace(/\.disabled$/, '')}.disabled`] : [rel]) await rm(safeJoin(dir, name), { force: true })
  for (const rel of p.removed) {
    const from = safeJoin(join(keep, 'files'), rel), to = safeJoin(dir, rel)
    if (!(await exists(from))) continue
    await mkdir(dirname(to), { recursive: true })
    await rm(to, { force: true })
    await rename(from, to)
  }
  if (await exists(join(keep, 'pack.json'))) await cp(join(keep, 'pack.json'), listing(instances, inst.id))
  // Ce que le joueur a ajouté depuis garde sa fiche.
  const before = p.before.content ?? [], since = inst.content.filter(c => !before.some(b => relOf(b) === relOf(c)))
  Object.assign(inst, { loaderVersion: undefined, missing: undefined, pack: undefined }, p.before, { content: [...before, ...since] })
}

/**
 * Fait passer une instance à la version du modpack installée dans `fresh`.
 * Ce que le joueur a ajouté, modifié, désactivé ou supprimé reste comme il l'a laissé ; ses mondes ne sont jamais touchés.
 */
export const applyPack = (instances: Instances, id: string, fresh: Instances, freshId: string): Promise<Instance> => instances.update(id, async inst => {
  const next = await fresh.get(freshId), was = await packFiles(instances, id), now = await packFiles(fresh, freshId)
  const dir = instances.gameDir(id), src = fresh.gameDir(freshId)
  const { mcVersion, loader, loaderVersion, content, pack, missing } = inst
  const change: Change = { id: randomBytes(6).toString('hex'), at: Date.now(), items: [], pack: { title: pack?.title ?? inst.name, before: structuredClone({ mcVersion, loader, loaderVersion, content, pack, missing }), added: [], removed: [] } }
  const { added, removed } = change.pack!, keep = join(instances.path(id), 'history', change.id)
  await mkdir(keep, { recursive: true })
  if (await exists(listing(instances, id))) await cp(listing(instances, id), join(keep, 'pack.json'))

  /** Un mod désactivé porte un autre nom sur le disque. */
  const onDisk = async (rel: string) => await exists(safeJoin(dir, rel)) ? rel : isContent(rel) && await exists(safeJoin(dir, `${rel}.disabled`)) ? `${rel}.disabled` : null
  const put = async (rel: string, to: string) => {
    const path = safeJoin(dir, to)
    await mkdir(dirname(path), { recursive: true })
    await rename(safeJoin(src, rel), path)
    added.push(to)
  }
  const take = async (rel: string) => {
    const to = safeJoin(join(keep, 'files'), rel)
    await mkdir(dirname(to), { recursive: true })
    await rename(safeJoin(dir, rel), to)
    removed.push(rel)
  }

  try {
    const here = new Set(content.map(c => c.projectId).filter(Boolean))
    // Un mod du pack que le joueur a supprimé ne revient pas avec la nouvelle version.
    const refused = new Set(Object.values(was.projects).filter(p => !here.has(p)))
    const off = new Set(content.filter(c => !c.enabled).flatMap(c => c.projectId ? [c.projectId, relOf(c)] : [relOf(c)]))
    const coming = new Set(Object.values(now.projects))

    for (const [rel, hash] of Object.entries(was.files)) {
      if (rel in now.files || rel.startsWith('saves/')) continue
      const at = await onDisk(rel)
      if (at && (isContent(rel) || await sha1(safeJoin(dir, at)) === hash)) await take(at)
    }
    // Un mod ajouté à la main, que le pack fournit maintenant, ferait doublon.
    for (const c of content) {
      const at = c.projectId && coming.has(c.projectId) && !(relOf(c) in now.files) ? await onDisk(relOf(c)) : null
      if (at) await take(at)
    }
    const worlds = new Set(await readdir(join(dir, 'saves')).catch(() => []))
    for (const [rel, hash] of Object.entries(now.files)) {
      if (rel.startsWith('saves/') && worlds.has(rel.split('/')[1])) continue
      const at = await onDisk(rel), project = now.projects[rel]
      if (!at) {
        // Absent alors que l'ancienne version l'avait posé : le joueur l'a supprimé, sauf s'il en avait pris une autre version.
        if (project ? refused.has(project) || (rel in was.files && !here.has(project)) : rel in was.files) continue
        await put(rel, isContent(rel) && ((project && off.has(project)) || off.has(rel)) ? `${rel}.disabled` : rel)
        continue
      }
      const current = await sha1(safeJoin(dir, at))
      if (current === hash) continue
      // Un réglage changé par le joueur passe avant celui du pack.
      if (!isContent(rel) && current !== was.files[rel]) continue
      await take(at)
      await put(rel, at)
    }
    await cp(listing(fresh, freshId), listing(instances, id))
  } catch (e) {
    await rollback(instances, inst, change)
    await rm(keep, { recursive: true, force: true })
    throw e
  }
  const known = new Map([...content, ...next.content].map(c => [relOf(c), c]))
  Object.assign(inst, { mcVersion: next.mcVersion, loader: next.loader, loaderVersion: next.loaderVersion, content: [...known.values()], pack: next.pack, missing: next.missing })
  await instances.pushHistory(inst, change)
})

/**
 * Change la version de Minecraft ou le loader. Les fichiers de `staging` (nommés 0, 1, 2…) remplacent les anciens ;
 * les mods de `off` n'existent pas pour la nouvelle version et sont désactivés.
 */
export const migrate = (instances: Instances, id: string, to: Pick<Instance, 'mcVersion' | 'loader' | 'loaderVersion'>, staging: string, plans: { old: ContentItem; item: ContentItem }[], off: ContentItem[]): Promise<Instance> => instances.update(id, async inst => {
  const dir = instances.gameDir(id), { mcVersion, loader, loaderVersion, content, pack, missing } = inst
  const change: Change = { id: randomBytes(6).toString('hex'), at: Date.now(), items: [], pack: { title: `Minecraft ${mcVersion}`, version: true, before: structuredClone({ mcVersion, loader, loaderVersion, content, pack, missing }), added: [], removed: [] } }
  const { added, removed } = change.pack!, keep = join(instances.path(id), 'history', change.id)
  const here = (c: ContentItem) => content.find(x => x.kind === c.kind && x.file === c.file)
  const move = async (c: ContentItem) => {
    const rel = c.enabled ? relOf(c) : `${relOf(c)}.disabled`, to = safeJoin(join(keep, 'files'), rel)
    await mkdir(dirname(to), { recursive: true })
    await rename(safeJoin(dir, rel), to)
    removed.push(rel)
    return to
  }
  await mkdir(keep, { recursive: true })
  if (await exists(listing(instances, id))) await cp(listing(instances, id), join(keep, 'pack.json'))
  try {
    for (const [i, { old, item }] of plans.entries()) {
      const c = here(old)
      if (!c) continue
      const rel = c.enabled ? relOf(item) : `${relOf(item)}.disabled`
      await move(c)
      await rename(join(staging, String(i)), safeJoin(dir, rel))
      added.push(rel)
      Object.assign(c, item, { enabled: c.enabled })
    }
    for (const o of off) {
      const c = here(o)
      if (!c?.enabled) continue
      const rel = `${relOf(c)}.disabled`
      await cp(await move(c), safeJoin(dir, rel))
      added.push(rel)
      c.enabled = false
    }
  } catch (e) {
    await rollback(instances, inst, change)
    await rm(keep, { recursive: true, force: true })
    throw e
  }
  // Le modpack ne correspond plus à cette version.
  Object.assign(inst, to, { loaderVersion: to.loaderVersion, pack: undefined, missing: undefined })
  await instances.pushHistory(inst, change)
})

/** Range avec le dernier changement les fichiers ajoutés juste après, pour que l'annulation les retire aussi. */
export const joinLast = (instances: Instances, id: string, before: Instance) => instances.update(id, inst => {
  const p = inst.history?.[0]?.pack
  if (p) p.added.push(...inst.content.filter(c => !before.content.some(b => relOf(b) === relOf(c))).map(relOf))
})
