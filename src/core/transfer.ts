import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fr } from '../shared/i18n'
import type { Instance, TransferCard, TransferItem } from '../shared/types'
import { isHost, type Instances } from './instances'
import { exists, writeJson, type Progress } from './net'
import { readZip, safeJoin, writeZip, type ZipEntry } from './zip'

/** Listes et réglages. Le compte et les clés n'y sont pas : ils sont chiffrés pour un seul ordinateur. */
const PREFS = ['lists.json', 'servers.json', 'options.json', 'sessions.json', 'settings.json']
/** Ce que Basalt ou Minecraft refont tout seuls. */
const ANYWHERE = new Set(['session.lock', 'basalt.pid', '.DS_Store', 'Thumbs.db', 'desktop.ini'])
const LOCAL = /^(instance\.json|history|next\.basalt|thumbs|minecraft\/(logs|crash-reports|debug|\.fabric|\.mixin\.out))$/
const STORED = /\.(zip|jar|mca|png|jpe?g|ogg|gz|dat|mp4)$/i
const ID = /^[a-z0-9-]{1,60}$/

interface Found { rel: string; path: string; size: number }
async function walk(dir: string, skip: (rel: string) => boolean = () => false, rel = '', parents: string[] = []): Promise<Found[]> {
  const here = await realpath(dir).catch(() => null)
  // Un raccourci qui ramène à un dossier parent tournerait en rond.
  if (!here || parents.includes(here)) return []
  const out: Found[] = []
  for (const name of await readdir(dir)) {
    const r = rel ? `${rel}/${name}` : name, path = join(dir, name)
    if (ANYWHERE.has(name) || skip(r)) continue
    const s = await stat(path).catch(() => null)
    if (s?.isDirectory()) out.push(...await walk(path, skip, r, [...parents, here]))
    else if (s?.isFile()) out.push({ rel: r, path, size: s.size })
  }
  return out
}
const sum = (l: Found[]) => l.reduce((n, f) => n + f.size, 0)
const json = <T>(path: string): Promise<T | null> => readFile(path, 'utf8').then(s => JSON.parse(s) as T).catch(() => null)
const folderOf = (i: TransferItem) => i.kind === 'host' ? 'hosted' : i.kind === 'instance' ? 'instances' : i.kind
const home = (id: string) => `${isHost(id) ? 'hosted' : 'instances'}/${id}`
const filesOf = (root: string, id: string) => walk(join(root, home(id)), r => LOCAL.test(r))

/** Tout ce que le joueur peut emporter, avec sa taille. */
export async function transferable(root: string, instances: Instances): Promise<TransferItem[]> {
  const out: TransferItem[] = []
  for (const i of [...await instances.list(), ...await instances.hosts()]) {
    const files = await filesOf(root, i.id), backups = files.filter(f => f.rel.startsWith('backups/'))
    out.push({ id: i.id, kind: isHost(i.id) ? 'host' : 'instance', name: i.name, size: sum(files) - sum(backups), backups: sum(backups) })
  }
  for (const kind of ['projects', 'skins'] as const) { const files = await walk(join(root, kind)).catch(() => []); if (files.length) out.push({ id: kind, kind, name: '', size: sum(files), backups: 0 }) }
  return [...out, { id: 'prefs', kind: 'prefs', name: '', size: 0, backups: 0 }]
}

async function room(dir: string, need: number): Promise<void> {
  const s = await statfs(dir).catch(() => null)
  if (s && s.bavail * s.bsize < need * 1.02 + 50_000_000) throw new Error(`Il n'y a pas assez de place : il faut ${Math.max(0.1, Math.ceil(need / 1e8) / 10)} Go libres.`)
}

/** Écrit tout dans un seul fichier, un .zip ordinaire que le joueur peut aussi ouvrir à la main. */
export async function exportAll(o: { root: string; instances: Instances; ids: string[]; backups: boolean; out: string; version: string; platform: string; progress: Progress }): Promise<void> {
  const items: TransferItem[] = [], entries: ZipEntry[] = []
  const take = (name: string, files: Found[]) => { for (const f of files) entries.push({ name: `${name}/${f.rel}`, path: f.path, store: STORED.test(f.rel) }) }
  for (const item of await transferable(o.root, o.instances)) {
    if (!o.ids.includes(item.id)) continue
    if (item.kind === 'instance' || item.kind === 'host') {
      const raw = await json<Instance>(join(o.root, home(item.id), 'instance.json'))
      if (!raw) continue
      // L'historique, le suivi du launcher officiel et le fichier partagé n'ont de sens que sur cet ordinateur.
      const card: Instance = { ...raw, history: undefined, official: undefined, share: undefined }
      entries.push({ name: `${home(item.id)}/instance.json`, data: Buffer.from(JSON.stringify(card)) })
      take(home(item.id), (await filesOf(o.root, item.id)).filter(f => o.backups || !f.rel.startsWith('backups/')))
      if (!o.backups) item.backups = 0
    } else if (item.kind === 'prefs') {
      for (const f of PREFS) {
        const v = await json<Record<string, unknown>>(join(o.root, f))
        if (!v) continue
        if (f === 'settings.json') for (const k of ['backupDir', 'lastBackup', 'seen']) delete v[k]
        entries.push({ name: `prefs/${f}`, data: Buffer.from(JSON.stringify(v)) })
      }
    } else take(item.kind, await walk(join(o.root, item.kind)))
    items.push(item)
  }
  if (!items.length) throw new Error('Choisis au moins une chose à emporter')
  const total = items.reduce((n, i) => n + i.size + i.backups, 0)
  await room(dirname(o.out), total)
  const card: TransferCard = { format: 1, version: o.version, platform: o.platform, created: Date.now(), items }
  try {
    await writeZip(o.out, [{ name: 'basalt.json', data: Buffer.from(JSON.stringify(card)) }, ...entries], n => o.progress(Math.min(n, total), total))
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException
    if (code === 'EFBIG') throw new Error('Ce disque refuse les fichiers de plus de 4 Go. Choisis un autre disque, ou formate ta clé USB en exFAT.')
    if (code === 'ENOSPC') throw new Error("Il n'y a plus de place sur ce disque")
    throw e
  }
}

/** Ce que contient un fichier d'export. `here` : déjà présent dans ce Basalt. */
export async function peekTransfer(path: string, root: string): Promise<TransferCard> {
  const sizes = new Map<string, number>()
  let raw = ''
  await readZip(path, (name, size) => {
    const [top, id, ...rest] = name.split('/'), key = top === 'instances' || top === 'hosted' ? id : top
    if (rest[0] !== 'backups') sizes.set(key, (sizes.get(key) ?? 0) + size); else sizes.set(`${key}/backups`, (sizes.get(`${key}/backups`) ?? 0) + size)
    return name === 'basalt.json' ? b => { raw = b.toString('utf8') } : null
  }).catch(() => { throw new Error("Ce fichier n'est pas un export de Basalt, ou il est incomplet") })
  let card: TransferCard
  try { card = JSON.parse(raw) as TransferCard; if (!Array.isArray(card.items)) throw new Error() } catch { throw new Error("Ce fichier n'est pas un export de Basalt") }
  if (card.format > 1) throw new Error("Cet export vient d'une version plus récente de Basalt. Mets Basalt à jour.")
  const items: TransferItem[] = []
  for (const i of card.items) {
    const known = i.kind === 'projects' || i.kind === 'skins' || i.kind === 'prefs' ? i.id === i.kind : (i.kind === 'instance' || i.kind === 'host') && ID.test(i.id) && isHost(i.id) === (i.kind === 'host')
    if (!known || !sizes.has(i.id)) continue
    const own = i.kind === 'instance' || i.kind === 'host'
    items.push({ id: i.id, kind: i.kind, name: String(i.name ?? '').slice(0, 60), size: sizes.get(i.id)!, backups: sizes.get(`${i.id}/backups`) ?? 0, here: own && !!await exists(join(root, folderOf(i), i.id)) || undefined })
  }
  if (!items.length) throw new Error("Ce fichier n'est pas un export de Basalt")
  return { format: 1, version: String(card.version), platform: String(card.platform), created: Number(card.created) || 0, items }
}

/** Windows refuse certains noms que Mac accepte. */
const windowsName = (rel: string) => rel.split('/').map(p => p.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '_').replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$1')).join('/')
const byId = <T extends { id: string }>(mine: T[] | null, theirs: T[] | null): T[] => [...mine ?? [], ...(Array.isArray(theirs) ? theirs : []).filter(x => typeof x?.id === 'string' && !mine?.some(m => m.id === x.id))]

/** Ajoute le contenu choisi, sans rien remplacer. Renvoie les réglages de l'autre ordinateur si celui-ci était vide. */
export async function importAll(o: { root: string; instances: Instances; path: string; ids: string[]; backups: boolean; windows: boolean; memoryMb: number; progress: Progress }): Promise<{ count: number; settings?: object }> {
  const card = await peekTransfer(o.path, o.root), chosen = card.items.filter(i => o.ids.includes(i.id))
  if (!chosen.length) throw new Error('Choisis au moins une chose à ajouter')
  const empty = !(await o.instances.list()).length && !(await o.instances.hosts()).length
  const work = join(o.root, 'tmp', randomBytes(6).toString('hex')), wanted = new Set(chosen.map(i => i.id)), total = chosen.reduce((n, i) => n + i.size + (o.backups ? i.backups : 0), 0)
  await mkdir(work, { recursive: true })
  try {
    await room(work, total)
    let done = 0
    await readZip(o.path, (name, size) => {
      const [top, id, third] = name.split('/'), own = top === 'instances' || top === 'hosted'
      if (own ? !wanted.has(id) || !ID.test(id) || isHost(id) !== (top === 'hosted') || (third === 'backups' && !o.backups) : !wanted.has(top) || !['projects', 'skins', 'prefs'].includes(top)) return null
      o.progress(done, total); done += size
      return safeJoin(work, o.windows ? windowsName(name) : name)
    }, true).catch(e => { if ((e as NodeJS.ErrnoException).code === 'ENOSPC') throw new Error("Il n'y a plus de place sur ce disque"); throw e })
    o.progress(total, total)

    // Tout est arrivé et vérifié : on prépare les fiches, puis chaque dossier est mis en place d'un coup.
    const ids = new Map<string, string>(), moves: [string, string][] = []
    for (const i of chosen) if (i.kind === 'instance' || i.kind === 'host') ids.set(i.id, await exists(join(o.root, home(i.id))) ? `${i.id.slice(0, 50)}-${randomBytes(3).toString('hex')}` : i.id)
    for (const [old, id] of ids) {
      const file = join(work, home(old), 'instance.json'), inst = await json<Instance>(file)
      if (!inst?.name || !inst.mcVersion || !inst.loader) throw new Error("Ce fichier est abîmé : une instance n'a plus sa fiche")
      const local = (u?: string) => u?.startsWith('basalt:') ? u.replace(`/${old}`, `/${id}`) : u
      Object.assign(inst, { id, name: id === old ? inst.name : fr`${inst.name.slice(0, 50)} (importée)`, memoryMb: Math.min(inst.memoryMb, o.memoryMb), icon: local(inst.icon), history: undefined, official: undefined, share: undefined })
      if (inst.art?.image) inst.art.image = local(inst.art.image)
      if (inst.host?.instanceId) inst.host.instanceId = ids.get(inst.host.instanceId) ?? inst.host.instanceId
      await writeJson(file, inst)
      await mkdir(join(work, home(old), 'minecraft'), { recursive: true })
      moves.push([join(work, home(old)), join(o.root, home(id))])
    }
    for (const p of await readdir(join(work, 'projects')).catch(() => [])) if (/^[0-9a-f]{12}$/.test(p) && !await exists(join(o.root, 'projects', p))) moves.push([join(work, 'projects', p), join(o.root, 'projects', p)])
    const merge = async (rel: string, from: string) => {
      const theirs = await json<{ id: string }[]>(join(work, from))
      if (theirs) await writeJson(join(o.root, rel), byId(await json<{ id: string }[]>(join(o.root, rel)), theirs))
    }
    for (const f of await readdir(join(work, 'skins')).catch(() => [])) if (/^[0-9a-f]{12}\.png$/.test(f) && !await exists(join(o.root, 'skins', f))) moves.push([join(work, 'skins', f), join(o.root, 'skins', f)])
    for (const [from, to] of moves) { await mkdir(dirname(to), { recursive: true }); await rename(from, to) }
    await merge('skins/skins.json', 'skins/skins.json')
    await merge('lists.json', 'prefs/lists.json')
    await merge('servers.json', 'prefs/servers.json')
    if (!await exists(join(o.root, 'options.json'))) await rename(join(work, 'prefs/options.json'), join(o.root, 'options.json')).catch(() => {})
    await joinSessions(o.root, join(work, 'prefs/sessions.json'), ids)
    const settings = empty ? await json<object>(join(work, 'prefs/settings.json')) : null
    return { count: ids.size, settings: settings ?? undefined }
  } finally { await rm(work, { recursive: true, force: true, maxRetries: 3 }) }
}

/** Le temps de jeu suit les instances importées. */
async function joinSessions(root: string, from: string, ids: Map<string, string>): Promise<void> {
  type Saved = { runs: Record<string, { id: string; start: number }>; read: Record<string, number> }
  const theirs = await json<Saved>(from)
  if (!theirs?.runs) return
  const mine = await json<Saved>(join(root, 'sessions.json')) ?? { runs: {}, read: {} }
  for (const [key, run] of Object.entries(theirs.runs)) {
    const id = ids.get(run?.id)
    if (id === run?.id) mine.runs[key] ??= run
  }
  await writeJson(join(root, 'sessions.json'), mine)
}
