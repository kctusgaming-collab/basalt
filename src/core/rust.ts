import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { ContentItem, RustFile, RustMod } from '../shared/types'
import { Cancelled, checkStop, stopSignal } from './cancel'
import { exists, writeJson } from './net'
import { toml } from './projects'
import { readZip, safeJoin } from './zip'

/** Horizon refait Minecraft en Rust. C'est une application à part, que Basalt commande sans rien lui prendre : elle garde sa connexion. */
const PROGRAM = process.platform === 'win32' ? 'horizon-launcher.exe' : 'horizon-launcher'
const INSIDE = join('Contents', 'MacOS', PROGRAM)

/** Endroits où son installateur la range. */
const places = (home: string): string[] => process.platform === 'win32' ? [join(process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Programs', 'Horizon Launcher', PROGRAM)]
  : process.platform === 'darwin' ? [...['/Applications', join(home, 'Applications')].flatMap(d => ['Horizon.app', 'Horizon Launcher.app'].map(a => join(d, a, INSIDE))), join(home, '.local', 'bin', PROGRAM)]
  : [join(home, '.local', 'bin', PROGRAM)]

/** `copies` : copie de chaque monde faite pour Horizon. `mods` : mods Rust ajoutés par Basalt, avec l'empreinte du fichier que le joueur a accepté. `built` : ceux de la dernière compilation, et la version du jeu qu'elle a donnée. */
interface Link { horizon: string; copies: Record<string, string>; mods?: Record<string, RustFile & { sha256: string }>; built?: { mods: string; version: string | null } }
interface Saved { path?: string; links: Record<string, Link> }

/** Ferme aussi le jeu ouvert par Horizon, pas seulement Horizon. Sans SIGKILL, le jeu a le temps d'enregistrer. */
export function killTree(p: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!p.pid || p.exitCode !== null) return
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(p.pid), '/T', ...(signal === 'SIGKILL' ? ['/F'] : [])], { windowsHide: true, stdio: 'ignore' }).once('error', () => p.kill())
  else try { process.kill(-p.pid, signal) } catch { p.kill(signal) }
}

/** Un mod écrit en Rust doit être compilé, les autres se lisent tels quels. */
const folder = (m: Pick<RustFile, 'native'>) => m.native ? 'horizon-native-mods' : 'horizon-mods'
const MODS = 'horizon-mods.txt'

/** Lit la fiche d'un mod .hmod, sans rien lancer. */
export async function readHmod(path: string): Promise<RustFile> {
  let raw = ''
  const bad = new Error(`${basename(path)} n'est pas un mod pour Horizon`)
  await readZip(path, (n, size) => n === 'horizon-mod.toml' && size < 1_000_000 ? b => { raw = b.toString('utf8').replace(/^\uFEFF/, '') } : null).catch(() => { throw bad })
  const top = raw.split(/^[ \t]*\[/m)[0], id = toml(top, 'id')
  if (!/^[a-z0-9_]{1,64}$/.test(id)) throw bad
  return { id, name: toml(top, 'name').slice(0, 80) || id, version: toml(top, 'version').slice(0, 40), description: toml(top, 'description').slice(0, 300), native: /^[ \t]*\[native\]/m.test(raw) }
}
const sha256 = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex')

/** Allume un mod dans la liste d'Horizon, ou l'en retire. Le reste de la liste ne bouge pas. */
async function setLine(home: string, id: string, on: boolean): Promise<void> {
  const file = join(home, MODS), old = await readFile(file, 'utf8').catch(() => '')
  const lines = old.split(/\r?\n/).filter(l => l.trim() && l.split(':')[0].trim() !== `mod.${id}`)
  if (on) lines.push(`mod.${id}:true`)
  await writeFile(`${file}.part`, lines.map(l => `${l}\n`).join(''))
  await rename(`${file}.part`, file)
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

  private instances = () => this.json<{ id: string; name: string; home: string; java: unknown; version?: string | null }[]>('instance', 'list')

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

  /** Mods Rust ajoutés par Basalt et toujours en place. */
  async files(id: string): Promise<RustFile[]> {
    const link = (await this.saved()).links[id], all = Object.values(link?.mods ?? {})
    const home = all.length ? (await this.instances()).find(i => i.id === link.horizon)?.home : undefined
    if (!home) return []
    const there = await Promise.all(all.map(m => exists(join(home, folder(m), `${m.id}.hmod`))))
    return all.filter((_, n) => there[n]).map(({ sha256: _, ...m }) => m).sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Range un mod .hmod dans l'instance d'Horizon et l'allume. Le joueur vient de l'accepter : on retient l'empreinte exacte du fichier. */
  async addFile(o: { id: string; name: string; path: string }): Promise<RustFile> {
    const mod = await readHmod(o.path), { mine, link, saved } = await this.mine(o.id, o.name, () => {})
    const dir = join(mine.home, folder(mod)), target = join(dir, `${mod.id}.hmod`), part = `${target}.part`
    await mkdir(dir, { recursive: true })
    try {
      await copyFile(o.path, part)
      if ((await readHmod(part)).id !== mod.id) throw new Error('Ce fichier vient de changer. Réessaie.')
      const hash = await sha256(part)
      // Une autre copie du même mod, sous un autre nom ou de l'autre sorte, ferait double emploi.
      for (const d of ['horizon-native-mods', 'horizon-mods']) for (const f of await readdir(join(mine.home, d)).catch(() => [] as string[])) {
        const path = join(mine.home, d, f)
        if (/\.hmod$/i.test(f) && path !== target && (await readHmod(path).catch(() => null))?.id === mod.id) await rm(path, { force: true })
      }
      await rename(part, target)
      await setLine(mine.home, mod.id, true)
      link.mods = { ...link.mods, [mod.id]: { ...mod, sha256: hash } }
      await writeJson(this.file(), saved)
    } catch (e) { await rm(part, { force: true }); throw e }
    return mod
  }

  async removeFile(id: string, modId: string): Promise<void> {
    const saved = await this.saved(), link = saved.links[id], mod = link?.mods?.[modId]
    if (!mod) return
    const home = (await this.instances()).find(i => i.id === link.horizon)?.home
    if (home) { await rm(join(home, folder(mod), `${mod.id}.hmod`), { force: true }); await setLine(home, mod.id, false) }
    delete link.mods![modId]
    await writeJson(this.file(), saved)
  }

  /** Compile les mods Rust dans le jeu s'ils ont changé. Sans mod ajouté par Basalt, c'est l'affaire d'Horizon. */
  private async build(id: string, step: (label: string) => void): Promise<void> {
    const saved = await this.saved(), link = saved.links[id]
    if (!Object.values(link?.mods ?? {}).some(m => m.native)) return
    const mine = (await this.instances()).find(i => i.id === link.horizon)
    if (!mine) return
    const dir = join(mine.home, 'horizon-native-mods'), files = (await readdir(dir).catch(() => [] as string[])).filter(f => /\.hmod$/i.test(f)).sort()
    const on = new Set((await readFile(join(mine.home, MODS), 'utf8').catch(() => '')).split(/\r?\n/).map(l => l.replace(/\s/g, '')).filter(l => l.endsWith(':true')).map(l => l.slice(4, -5)))
    const now: string[] = []
    let accepted = true
    for (const f of files) {
      const mod = await readHmod(join(dir, f)).catch(() => null)
      if (!mod || !on.has(mod.id)) continue
      const hash = await sha256(join(dir, f))
      now.push(`${mod.id}:${hash}`)
      // Un fichier venu d'ailleurs, ou changé depuis, n'a pas l'accord du joueur : Horizon le demandera lui-même.
      if (link.mods![mod.id]?.sha256 !== hash) accepted = false
    }
    const mods = now.join(' ')
    if (!now.length || (link.built?.mods === mods && link.built.version === (mine.version ?? null))) return
    step('Compilation de tes mods Rust')
    try { await this.ask('native-build', `--instance=${mine.id}`, '--back-up-worlds', ...(accepted ? ['--trust-native-code'] : [])) } catch (e) {
      if (e instanceof Cancelled) throw e
      if (!accepted) throw new Error('Un mod Rust a été ajouté ou changé en dehors de Basalt. Ouvre Horizon pour donner ton accord, puis relance.', { cause: e })
      throw new Error(`Tes mods Rust n'ont pas pu être compilés. Retire le dernier ajouté, ou demande une version plus récente à son auteur. ${(e as Error).message}`, { cause: e })
    }
    link.built = { mods, version: (await this.instances()).find(i => i.id === mine.id)?.version ?? null }
    await writeJson(this.file(), saved)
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
    await this.build(o.id, o.step)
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
