import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { ContentItem, RustMod } from '../shared/types'
import { Cancelled, checkStop, stopSignal } from './cancel'
import { exists, writeJson } from './net'
import { safeJoin } from './zip'

/** Horizon refait Minecraft en Rust. C'est une application à part, que Basalt commande sans rien lui prendre : elle garde sa connexion. */
const PROGRAM = process.platform === 'win32' ? 'horizon-launcher.exe' : 'horizon-launcher'
const INSIDE = join('Contents', 'MacOS', PROGRAM)

/** Endroits où son installateur la range. */
const places = (home: string): string[] => process.platform === 'win32' ? [join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'Horizon Launcher', PROGRAM)]
  : process.platform === 'darwin' ? [...['/Applications', join(home, 'Applications')].flatMap(d => ['Horizon.app', 'Horizon Launcher.app'].map(a => join(d, a, INSIDE))), join(home, '.local', 'bin', PROGRAM)]
  : [join(home, '.local', 'bin', PROGRAM)]

/** `copies` : copie de chaque monde faite pour Horizon. */
interface Link { horizon: string; copies: Record<string, string> }
interface Saved { path?: string; links: Record<string, Link> }

/** Ferme aussi le jeu ouvert par Horizon, pas seulement Horizon. Sans SIGKILL, le jeu a le temps d'enregistrer. */
export function killTree(p: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!p.pid || p.exitCode !== null) return
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(p.pid), '/T', ...(signal === 'SIGKILL' ? ['/F'] : [])], { windowsHide: true, stdio: 'ignore' }).once('error', () => p.kill())
  else try { process.kill(-p.pid, signal) } catch { p.kill(signal) }
}

export class Rust {
  constructor(private root: string, private home = homedir()) {}
  private file = () => join(this.root, 'horizon.json')
  private saved = async (): Promise<Saved> => ({ links: {}, ...await readFile(this.file(), 'utf8').then(s => JSON.parse(s) as Saved, () => null) })

  async find(): Promise<string | null> {
    const { path } = await this.saved()
    for (const p of [path, ...places(this.home)]) if (p && await exists(p)) return p
    return null
  }

  /** Application montrée par le joueur, quand elle est rangée ailleurs. */
  async choose(path: string): Promise<void> {
    const real = path.endsWith('.app') ? join(path, INSIDE) : path
    if (basename(real).toLowerCase() !== PROGRAM || !await exists(real)) throw new Error("Ce fichier n'est pas l'application Horizon")
    await writeJson(this.file(), { ...await this.saved(), path: real })
  }

  private async start(args: string[]): Promise<ChildProcess> {
    const exe = await this.find()
    if (!exe) throw new Error("Horizon n'est pas installé sur cet ordinateur")
    checkStop()
    return spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
  }

  /** Ce que répond une commande d'Horizon. */
  private async ask(...args: string[]): Promise<string> {
    const p = await this.start(args), stop = stopSignal(), kill = () => { killTree(p); setTimeout(() => killTree(p, 'SIGKILL'), 5000).unref() }
    return new Promise((ok, ko) => {
      let out = '', err = ''
      p.stdout!.setEncoding('utf8').on('data', (d: string) => { out += d })
      p.stderr!.setEncoding('utf8').on('data', (d: string) => { err = (err + d).slice(-4000) })
      if (stop?.aborted) kill()
      stop?.addEventListener('abort', kill, { once: true })
      p.once('error', e => ko(new Error("Horizon n'a pas pu s'ouvrir", { cause: e })))
      p.once('close', code => {
        stop?.removeEventListener('abort', kill)
        if (stop?.aborted) ko(new Cancelled())
        else if (code === 0) ok(out)
        else ko(new Error(`Horizon a répondu : ${err.trim().split('\n').pop()?.replace(/^error: /i, '').slice(0, 300) || `code ${code}`}`))
      })
    })
  }
  private async json<T>(...args: string[]): Promise<T> {
    const text = await this.ask('--json', ...args)
    try { return JSON.parse(text) as T } catch { throw new Error('Horizon a changé, et Basalt ne comprend plus ses réponses. Mets Basalt à jour.') }
  }

  /** Compte utilisé par Horizon, ou null s'il n'y en a aucun qui possède le jeu. */
  async account(): Promise<string | null> {
    const r = await this.json<{ accounts: { name: string; selected: boolean }[]; owner: boolean }>('account', 'list')
    return r.owner ? (r.accounts.find(a => a.selected) ?? r.accounts[0])?.name ?? null : null
  }

  private instances = () => this.json<{ id: string; name: string; home: string; java: unknown }[]>('instance', 'list')

  /** Mondes de l'instance qui ont déjà leur copie chez Horizon. */
  async copies(id: string): Promise<string[]> {
    const link = (await this.saved()).links[id]
    const home = link && (await this.instances()).find(i => i.id === link.horizon)?.home
    if (!home) return []
    const there = await readdir(join(home, 'saves')).catch(() => [] as string[])
    return Object.entries(link.copies).filter(([, copy]) => there.includes(copy)).map(([w]) => w)
  }

  /** L'instance d'Horizon qui va avec celle-ci. Elle est créée la première fois. */
  private async mine(id: string, name: string, step: (label: string) => void) {
    const saved = await this.saved()
    let all = await this.instances(), link = saved.links[id], mine = all.find(i => i.id === link?.horizon && !i.java)
    if (!mine) {
      step("Création de l'instance dans Horizon")
      let free = `${name} (Basalt)`
      for (let n = 2; all.some(i => i.name.toLowerCase() === free.toLowerCase()); n++) free = `${name} (Basalt ${n})`
      const before = new Set(all.map(i => i.id))
      await this.ask('instance', 'create', '--', free)
      all = await this.instances()
      mine = all.find(i => !before.has(i.id) && i.name === free)
      if (!mine) throw new Error("Horizon n'a pas créé l'instance")
      link = saved.links[id] = { horizon: mine.id, copies: {} }
      await writeJson(this.file(), saved)
    }
    return { mine, link, saved }
  }

  /** Ce que chaque mod de l'instance donnerait chez Horizon, qui lit le mod sans le lancer. */
  async mods(id: string, content: ContentItem[], progress: (done: number, total: number) => void): Promise<RustMod[]> {
    const list = content.filter(c => c.kind === 'mod' && c.enabled), out: RustMod[] = []
    const link = (await this.saved()).links[id], there = !!link && (await this.instances()).some(i => i.id === link.horizon)
    const have = new Set(there ? (await this.json<{ project: string; slug?: string }[]>('mods', 'list', `--instance=${link.horizon}`)).flatMap(m => [m.project, m.slug ?? m.project]) : [])
    let next = 0
    progress(0, list.length)
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, async () => {
      while (next < list.length) {
        const n = next++, { title, icon, projectId } = list[n]
        const m: RustMod = out[n] = { title, icon, projectId, verdict: 'unknown', blocks: 0, items: 0, have: !!projectId && have.has(projectId) }
        // Horizon ne prend les mods que sur Modrinth.
        if (projectId && /^[\w-]+$/.test(projectId)) try {
          const r = await this.json<{ verdict: string; ports: string[] }>('mods', 'check', '--everything', '--', projectId)
          const count = (what: string) => Number(r.ports.map(p => new RegExp(`^(\\d+) ${what}s?$`).exec(p)?.[1]).find(Boolean) ?? 0)
          if (['works', 'partly', 'no'].includes(r.verdict)) m.verdict = r.verdict as RustMod['verdict']
          m.blocks = count('block'); m.items = count('item')
        } catch (e) { if (e instanceof Cancelled) throw e }
        progress(out.filter(Boolean).length, list.length)
      }
    }))
    const order = ['works', 'partly', 'unknown', 'no']
    return out.sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict))
  }

  /** Convertit ces mods, et rend les noms de ceux qui n'ont pas pu l'être. */
  async convert(o: { id: string; name: string; mods: { projectId: string; title: string }[]; step: (label: string) => void; progress: (done: number, total: number) => void }): Promise<string[]> {
    const { mine } = await this.mine(o.id, o.name, o.step), failed: string[] = []
    // Un par un : Horizon écrit la même liste à chaque fois.
    for (const [n, m] of o.mods.entries()) {
      o.progress(n, o.mods.length)
      try { await this.ask('mods', 'install', '--everything', `--instance=${mine.id}`, '--', m.projectId) } catch (e) { if (e instanceof Cancelled) throw e; failed.push(m.title) }
    }
    return failed
  }

  /** Prépare tout, puis ouvre le jeu. `world` est toujours une copie : `fresh` en refait une neuve, sans toucher à l'ancienne. */
  async play(o: { id: string; name: string; gameDir: string; world?: string; fresh?: boolean; step: (label: string) => void }): Promise<ChildProcess> {
    if (!await this.account()) throw new Error('Connecte-toi dans Horizon avec un compte qui possède Minecraft')
    const { mine, link, saved } = await this.mine(o.id, o.name, o.step)
    let copy = o.world && link.copies[o.world]
    const saves = join(mine.home, 'saves')
    if (o.world && (o.fresh || !copy || !await exists(join(saves, copy)))) {
      o.step('Copie du monde')
      const there = new Set((await readdir(saves).catch(() => [] as string[])).map(f => f.toLowerCase()))
      copy = o.world
      for (let n = 2; there.has(copy.toLowerCase()); n++) copy = `${o.world} (${n})`
      const part = join(mine.home, `basalt-${Date.now()}.part`)
      try {
        await mkdir(saves, { recursive: true })
        await cp(safeJoin(join(o.gameDir, 'saves'), o.world), part, { recursive: true, filter: f => { checkStop(); return basename(f) !== 'session.lock' } })
        await rename(part, join(saves, copy))
      } catch (e) { await rm(part, { recursive: true, force: true }); throw e }
      link.copies[o.world] = copy
      await writeJson(this.file(), saved)
    }
    // Horizon installe ses versions lui-même, et vérifie leur signature.
    const newest = (await this.ask('versions', '--installed')).split('\n').find(l => /\bprepared\b/.test(l))
    if (!newest || newest.includes('not prepared')) {
      o.step('Téléchargement du jeu en Rust')
      const { installed } = await this.json<{ installed: string }>('install', 'latest', '--download-only')
      o.step('Préparation du jeu en Rust')
      await this.ask('prepare', '--download', `--version=${installed}`)
    }
    o.step('Ouverture du jeu en Rust')
    const p = await this.start(['play', `--instance=${mine.id}`, ...(copy ? [`--world=${copy}`] : [])])
    await new Promise<void>((ok, ko) => { p.once('spawn', ok).once('error', e => ko(new Error("Horizon n'a pas pu s'ouvrir", { cause: e }))) })
    return p
  }

  /** Ouvre la fenêtre d'Horizon, pour s'y connecter. */
  async open(): Promise<void> {
    const exe = await this.find()
    if (!exe) throw new Error("Horizon n'est pas installé sur cet ordinateur")
    await new Promise<void>((ok, ko) => { const p = spawn(exe, [], { detached: true, stdio: 'ignore' }); p.once('spawn', () => { p.unref(); ok() }).once('error', e => ko(new Error("Horizon n'a pas pu s'ouvrir", { cause: e }))) })
  }
}
