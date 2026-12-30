import { randomBytes } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Instance, ModSearch } from '../shared/types'
import type { Instances } from './instances'
import { writeJson } from './net'
import { readZip, safeJoin } from './zip'

/** Fichier de mod, avec les autres fichiers dont il a besoin pour démarrer. */
export interface Piece { file: string; needs: string[] }
export type Outcome = 'ok' | 'crash' | /** Il manque un mod à un autre : l'essai ne dit rien. */ 'needs'

const low = (s: string) => s.toLowerCase().replaceAll('-', '_')
/** Fournis par le jeu ou le loader. */
const BUILTIN = new Set(['minecraft', 'java', 'fabricloader', 'fabric_loader', 'quilt_loader', 'forge', 'neoforge', 'mcp', 'fml', 'javafml', 'lowcodefml'])

/** Ce qu'un mod ou un plugin apporte, bibliothèques incluses dans son fichier comprises, et ce qu'il demande. */
async function readCard(path: string, tmp: string, depth = 0): Promise<{ ids: string[]; needs: string[] }> {
  const ids: string[] = [], needs: string[] = [], inner: string[] = []
  const read = (fn: (s: string) => void) => (b: Buffer) => { try { fn(b.toString('utf8')) } catch { /* fiche illisible */ } }
  const json = (s: string) => JSON.parse(s.replace(/[\x00-\x1f]/g, ' '))
  await readZip(path, n => {
    if (n === 'fabric.mod.json') return read(s => { const j = json(s); ids.push(j.id, ...j.provides ?? []); needs.push(...Object.keys(j.depends ?? {})) })
    if (n === 'quilt.mod.json') return read(s => { const j = json(s).quilt_loader, name = (x: string | { id: string }) => (typeof x === 'string' ? x : x.id).split(':').pop()!; ids.push(j.id, ...(j.provides ?? []).map(name)); needs.push(...(j.depends ?? []).filter((d: { optional?: boolean }) => !d.optional).map(name)) })
    if (/^META-INF\/(neoforge\.)?mods\.toml$/.test(n)) return read(s => {
      const lib = /^\s*modLoader\s*=\s*["']([\w-]+)["']/m.exec(s)?.[1]
      if (lib) needs.push(lib)
      for (const part of s.split(/^\s*(?=\[\[)/m)) {
        const id = /^\s*["']?modId["']?\s*=\s*["']([\w-]+)["']/m.exec(part)?.[1]
        if (!id) continue
        if (/^\[\[\s*mods\s*\]\]/.test(part)) ids.push(id)
        else if (/^\[\[\s*dependencies/.test(part) && !/^\s*mandatory\s*=\s*false/m.test(part) && !/^\s*type\s*=\s*["'](?!required)/mi.test(part)) needs.push(id)
      }
    })
    if (n === 'mcmod.info') return read(s => { const j = json(s); for (const m of Array.isArray(j) ? j : j.modList ?? []) { ids.push(m.modid); needs.push(...(m.requiredMods ?? []).map((r: string) => r.split('@')[0])) } })
    if (n === 'plugin.yml' || n === 'paper-plugin.yml') return read(s => {
      const name = /^name:\s*["']?([\w.-]+)/m.exec(s)?.[1], list = /^depend:\s*(?:\[([^\]]*)\]|((?:\r?\n\s*-\s*.+)+))/m.exec(s)
      if (name) ids.push(name)
      needs.push(...(list?.[1] ?? list?.[2] ?? '').split(/[,\n]/).map(x => x.replace(/^\s*-?\s*["']?|["'\s]+$/g, '')).filter(Boolean))
    })
    if (depth < 2 && /^META-INF\/(jars|jarjar)\/[^/]+\.jar$/.test(n)) { const to = safeJoin(tmp, `${randomBytes(6).toString('hex')}.jar`); inner.push(to); return to }
    return null
  }).catch(() => {})
  for (const f of inner) ids.push(...(await readCard(f, tmp, depth + 1)).ids)
  return { ids: ids.filter(x => typeof x === 'string').map(low), needs: needs.filter(x => typeof x === 'string').map(low).filter(x => !BUILTIN.has(x)) }
}

/** Mods activés, chacun placé après ceux dont il a besoin. */
export async function pieces(instances: Instances, inst: Instance, root: string): Promise<Piece[]> {
  const on = inst.content.filter(c => c.kind === 'mod' && c.enabled), tmp = join(root, 'tmp', randomBytes(6).toString('hex'))
  try {
    const cards = new Map<string, { ids: string[]; needs: string[] }>()
    for (const c of on) cards.set(c.file, await readCard(instances.contentPath(inst.id, 'mod', c.file), tmp))
    const owner = new Map<string, string>()
    for (const [file, c] of cards) for (const id of c.ids) if (!owner.has(id)) owner.set(id, file)
    const out: Piece[] = [], seen = new Set<string>()
    const visit = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const needs = [...new Set(cards.get(file)!.needs.flatMap(n => owner.get(n) ?? []))].filter(f => f !== file)
      needs.forEach(visit)
      out.push({ file, needs })
    }
    for (const c of on) visit(c.file)
    return out
  } finally { await rm(tmp, { recursive: true, force: true, maxRetries: 3 }) }
}

export type Found = { files: string[] } | /** Tout marche avec tous les mods. */ 'fine' | /** Le problème est là même sans mods. */ 'without'

/**
 * Trouve le plus petit groupe de mods qui suffit à causer le problème, en coupant la liste en deux à chaque essai.
 * `check` : vérifie d'abord que le problème est là avec tous les mods.
 */
export async function narrow(list: Piece[], bad: (on: string[]) => Promise<boolean>, check = true, progress: (left: number, suspects: number) => void = () => {}): Promise<Found> {
  const needs = new Map(list.map(p => [p.file, p.needs])), known = new Map<string, boolean>()
  const close = (files: string[]) => { const all = new Set<string>(), add = (f: string) => { if (!all.has(f)) { all.add(f); needs.get(f)?.forEach(add) } }; files.forEach(add); return list.map(p => p.file).filter(f => all.has(f)) }
  const ask = async (files: string[]) => { const on = close(files), key = on.join('\n'); if (!known.has(key)) known.set(key, await bad(on)); return known.get(key)! }
  const steps = (n: number) => Math.ceil(Math.log2(Math.max(1, n)))
  let rest = list.map(p => p.file), fixed: string[] = []
  progress(steps(rest.length) + (check ? 2 : 1), rest.length)
  if (check && !await ask(rest)) return 'fine'
  known.set(close(rest).join('\n'), true)
  progress(steps(rest.length) + 1, rest.length)
  if (await ask([])) return 'without'
  for (;;) {
    let good = 0, end = rest.length
    while (end - good > 1) {
      progress(steps(end - good) + 1, end - good)
      const mid = (good + end) >> 1
      if (await ask([...fixed, ...rest.slice(0, mid)])) end = mid; else good = mid
    }
    fixed = [rest[end - 1], ...fixed]
    rest = rest.slice(0, end - 1)
    progress(1, fixed.length)
    if (!rest.length || fixed.length >= 4 || await ask(fixed)) return { files: fixed }
  }
}

/** Fin voulue d'une recherche. */
class Halt extends Error { constructor(public why: 'stop' | 'needs') { super(why) } }

interface Saved { auto: boolean; enabled: string[]; pieces: Piece[]; answers: boolean[] }
interface Entry { saved: Saved; view: ModSearch; cancel: () => void; cancelled: Promise<never>; reply?: (bad: boolean) => void }
interface Options {
  root: string; instances: Instances
  /** Lance le jeu ou le serveur, et dit s'il plante. */
  trial: (id: string) => Promise<Outcome>
  abort: (id: string) => Promise<void>
  onChange: () => void
  onEnd: (id: string, view: ModSearch | null, error?: Error) => void
}

/** Recherches en cours. L'état d'origine est gardé sur le disque : aucun mod ne reste désactivé par accident. */
export class Searches {
  private all = new Map<string, Entry>()
  constructor(private o: Options) {}
  private file = (id: string) => join(this.o.instances.path(id), 'search.json')
  /** `auto` : seulement les recherches qui lancent le jeu toutes seules. */
  busy = (id: string, auto = false) => { const e = this.all.get(id); return !!e && e.view.status !== 'done' && (!auto || e.view.auto) }
  list = (): Record<string, ModSearch> => Object.fromEntries([...this.all].map(([id, e]) => [id, e.view]))

  async start(id: string, auto: boolean): Promise<void> {
    if (this.busy(id)) throw new Error('Une recherche est déjà en cours')
    const inst = await this.o.instances.get(id), list = await pieces(this.o.instances, inst, this.o.root)
    if (list.length < 2) throw new Error('Il faut au moins deux mods activés pour chercher')
    await this.open(id, { auto, enabled: list.map(p => p.file), pieces: list, answers: [] })
  }
  private async open(id: string, saved: Saved) {
    await writeJson(this.file(id), saved)
    let cancel!: () => void
    const cancelled = new Promise<never>((_, ko) => { cancel = () => ko(new Halt('stop')) })
    cancelled.catch(() => {})
    const e: Entry = { saved, cancel, cancelled, view: { auto: saved.auto, status: 'running', tries: 0, left: 0, suspects: saved.pieces.length, total: saved.pieces.length, on: saved.pieces.length } }
    this.all.set(id, e)
    void this.run(id, e)
  }
  private async run(id: string, e: Entry) {
    const { saved, view } = e, past = [...saved.answers], show = (v: Partial<ModSearch>) => { Object.assign(view, v); this.o.onChange() }
    try {
      const found = await narrow(saved.pieces, async on => {
        const known = past.shift()
        view.tries++
        if (known !== undefined) return known
        await this.o.instances.setMods(id, saved.enabled, new Set(on))
        show({ on: on.length, status: saved.auto ? 'running' : 'asking' })
        let bad: boolean
        if (saved.auto) {
          const r = await Promise.race([this.o.trial(id), e.cancelled])
          if (r === 'needs' && view.tries === 1) throw new Halt('needs')
          bad = r === 'crash'
        } else bad = await Promise.race([new Promise<boolean>(ok => { e.reply = ok }), e.cancelled])
        saved.answers.push(bad)
        await writeJson(this.file(id), saved)
        return bad
      }, saved.auto, (left, suspects) => show({ left, suspects }))
      const { content } = await this.o.instances.get(id)
      await this.restore(id, saved)
      view.result = typeof found === 'string' ? { kind: found, mods: [] } : { kind: 'mods', mods: found.files.map(file => ({ file, title: content.find(c => c.kind === 'mod' && c.file === file)?.title ?? file })) }
      show({ status: 'done' })
      this.o.onEnd(id, view)
    } catch (err) {
      await this.restore(id, saved).catch(() => {})
      const why = err instanceof Halt ? err.why : ''
      if (why === 'needs') { view.result = { kind: 'needs', mods: [] }; show({ status: 'done' }); this.o.onEnd(id, view); return }
      if (this.all.get(id) === e) this.all.delete(id)
      this.o.onChange()
      this.o.onEnd(id, null, why === 'stop' ? undefined : err as Error)
    }
  }
  private async restore(id: string, saved: Saved, off: string[] = []) {
    await this.o.instances.setMods(id, saved.enabled, new Set(saved.enabled.filter(f => !off.includes(f))))
    await rm(this.file(id), { force: true })
  }

  answer(id: string, bad: boolean) {
    const e = this.all.get(id)
    if (e?.view.status !== 'asking' || !e.reply) return
    const { reply } = e
    e.reply = undefined
    e.view.status = 'running'
    reply(bad)
  }
  /** Arrête la recherche et remet tous les mods, ou ferme son résultat. */
  async stop(id: string): Promise<void> {
    const e = this.all.get(id)
    if (!e) return
    if (e.view.status === 'done') { this.all.delete(id); this.o.onChange(); return }
    // L'essai en cours doit être fini avant de toucher aux fichiers.
    if (e.view.auto) await this.o.abort(id)
    e.cancel()
  }
  /** Après une fermeture de Basalt : reprend les recherches faites à la main, et annule les autres. */
  async resume(): Promise<void> {
    for (const i of [...await this.o.instances.list(), ...await this.o.instances.hosts()]) {
      const saved = await readFile(this.file(i.id), 'utf8').then(s => JSON.parse(s) as Saved, () => null)
      if (!saved?.enabled) continue
      if (saved.auto) await this.restore(i.id, saved); else await this.open(i.id, saved)
    }
  }
}

/** Le jeu est arrivé jusqu'à son menu. */
export const GAME_READY = /Created: \d+x\d+(x\d+)? .*atlas|Sound engine started|SoundSystem.*(Ready|started)/i
/** Il a planté, même si une fenêtre d'erreur reste ouverte. */
export const GAME_BROKEN = /---- Minecraft Crash Report ----|#@!@# Game crashed|Failed to start the minecraft server|Loading errors encountered|ModLoadingException|LoadingFailedException|Failed to complete lifecycle event/
export const GAME_NEEDS = /Incompatible mods found|Some of your mods are incompatible|Missing or unsupported mandatory dependencies|UnknownDependencyException/
