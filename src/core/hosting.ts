import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { totalmem } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import type { Diagnosis, Host, HostInfo, HostLive, HostPlayers, Instance, PlayerAction } from '../shared/types'
import { diagnose } from './culprit'
import type { Instances } from './instances'
import { parseServer, splitArgs } from './launch'
import { latestLoader, serverSoftware } from './loaders'
import { compareVersions, type Mojang } from './mojang'
import { download, exists, getJson, HttpError, lock, writeJson, type Progress } from './net'
import { homeAddress, openPort, type Opened } from './upnp'
import { readZip } from './zip'

const exec = promisify(execFile)
type Step = (label: string) => Progress

/* --- server.properties --- */

const unescape = (s: string) => s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c: string) => c.length === 5 ? String.fromCharCode(parseInt(c.slice(1), 16)) : ({ n: '\n', t: '\t', r: '\r', f: '\f' } as Record<string, string>)[c] ?? c)
const escape = (s: string) => s.replace(/[\\:=#!]/g, '\\$&').replace(/\n/g, '\\n').replace(/^ /, '\\ ').replace(/[^\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
const MODES = ['survival', 'creative', 'adventure', 'spectator'], LEVELS = ['peaceful', 'easy', 'normal', 'hard']
/** Avant la 1.14, ces deux réglages étaient des nombres. */
const NUMBERED: Record<string, string[]> = { gamemode: MODES, difficulty: LEVELS }

export function parseProps(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const l of text.split(/\r?\n/)) {
    const m = /^\s*([^#!\s=:][^=:\s]*)\s*[=:]\s?(.*)$/.exec(l)
    if (m) out[unescape(m[1])] = NUMBERED[m[1]]?.[Number(m[2] || NaN)] ?? unescape(m[2])
  }
  return out
}
/** Change des réglages sans toucher aux autres lignes. */
export function patchProps(text: string, patch: Record<string, string>, mc: string): string {
  const left = new Map(Object.entries(patch))
  const line = (k: string, v: string) => `${k}=${escape(NUMBERED[k] && compareVersions(mc, '1.14') < 0 && /^1\./.test(mc) ? String(Math.max(0, NUMBERED[k].indexOf(v))) : v)}`
  const lines = text.split(/\r?\n/).map(l => {
    const k = /^\s*([^#!\s=:][^=:\s]*)\s*[=:]/.exec(l)?.[1]
    if (k === undefined || !left.has(k)) return l
    const v = left.get(k)!
    left.delete(k)
    return line(k, v)
  })
  while (lines.at(-1) === '') lines.pop()
  return [...lines, ...[...left].map(([k, v]) => line(k, v)), ''].join('\n')
}
/** Ces réglages se changent ailleurs, ou contiennent un secret. */
const HIDDEN = /^(server-port|server-ip|level-name|query\.port|.*(password|secret).*)$/

/* --- Règles du monde --- */

/** Nom de chaque règle avant et depuis la 1.21.11, qui les a toutes renommées. */
export const RULES: Record<string, string> = {
  keepInventory: 'keep_inventory', mobGriefing: 'mob_griefing', doDaylightCycle: 'advance_time', doWeatherCycle: 'advance_weather', doMobSpawning: 'spawn_mobs', doInsomnia: 'spawn_phantoms',
  doImmediateRespawn: 'immediate_respawn', fallDamage: 'fall_damage', naturalRegeneration: 'natural_health_regeneration', pvp: 'pvp', showDeathMessages: 'show_death_messages', announceAdvancements: 'show_advancement_messages',
  playersSleepingPercentage: 'players_sleeping_percentage', randomTickSpeed: 'random_tick_speed',
}
const ruleName = (rule: string, mc: string) => /^1\./.test(mc) && compareVersions(mc, '1.21.11') < 0 ? rule : RULES[rule]
/** Réponse du serveur quand on lui demande une règle. */
export const readRule = (t: string): [string, string] | null => { const m = /^(?:Game ?rule )?(?:minecraft:)?(\w+)(?: is currently set to:? ?| = )(\w+)$/.exec(t); return m && [m[1], m[2]] }

/* --- Joueurs --- */

const NAME = /^\w{1,16}$/
const dashed = (u: string) => u.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
interface Entry { uuid: string; name: string; reason?: string; level?: number }
const FILES = { ops: 'ops.json', whitelist: 'whitelist.json', banned: 'banned-players.json' } as const

/** Texte d'une ligne du journal, sans l'heure. Paper écrit « [12:00:00 INFO]: ». */
const message = (l: string): string | null => /^(?:\[[^\]]*\] \[[^\]]*\](?: \[[^\]]*\])?|\[[\d:]+ [A-Z]+\]): (.*)$/.exec(l)?.[1] ?? null

/** Ce que raconte une ligne du journal d'un serveur. */
export function readLine(l: string): { ready?: true; join?: string; leave?: string; saved?: true; stopping?: true; broken?: true } {
  // Les messages des joueurs commencent par « <nom> » : ils ne peuvent pas passer pour ceux du serveur.
  const said = message(l)
  if (said === null) return {}
  // Depuis 2026, les annonces du serveur commencent par « System chat ».
  const t = said.replace(/^System chat: /, '')
  if (/^Done \([\d.,]+s\)!/.test(t)) return { ready: true }
  if (/^Saved the (game|world)/.test(t)) return { saved: true }
  if (/^\*{4} FAILED TO BIND TO PORT|^This crash report has been saved to/.test(t)) return { broken: true }
  if (/^Stopping (the )?server/.test(t)) return { stopping: true }
  const p = /^(\w{1,16})(?: \(formerly known as \w{1,16}\))? (joined|left) the game$/.exec(t)
  return p ? p[2] === 'joined' ? { join: p[1] } : { leave: p[1] } : {}
}

/** Explique pourquoi un serveur ne s'est pas ouvert. */
export function explainHost(lines: string[], port: number): Diagnosis | null {
  const text = lines.join('\n')
  if (/FAILED TO BIND TO PORT|Address already in use/.test(text)) return { title: `Le port ${port} est déjà pris par un autre programme`, details: ['Choisis un autre port dans les réglages du serveur.'] }
  if (/session\.lock|DirectoryLock|already locked/.test(text)) return { title: 'Ce monde est déjà ouvert ailleurs', details: ['Ferme le jeu ou le serveur qui utilise ce monde, puis relance.'] }
  if (/Invalid dist DEDICATED_SERVER|environment type SERVER|NoClassDefFoundError: net\/minecraft\/client/.test(text)) return { vague: true, title: 'Un mod ne marche pas sur un serveur', details: ["Désactive les mods d'affichage, comme les minicartes ou les menus, puis relance."] }
  return null
}

/** Arguments ajoutés contre la faille Log4Shell, qui permettait à un joueur de prendre la main sur un serveur. */
async function shield(mc: string, loader: string, dir: string): Promise<string[]> {
  if (!/^1\.\d/.test(mc) || compareVersions(mc, '1.18.1') >= 0) return []
  // Toutes les versions de Paper proposées sont déjà corrigées.
  if (loader === 'paper') return ['-Dlog4j2.formatMsgNoLookups=true']
  // Forge a corrigé ses versions de la 1.12 à la 1.16, et ne démarre pas avec ce fichier.
  if (compareVersions(mc, '1.17') >= 0 || (loader === 'forge' && compareVersions(mc, '1.12') >= 0)) return ['-Dlog4j2.formatMsgNoLookups=true']
  const [file, sha1] = compareVersions(mc, '1.12') >= 0 ? ['log4j2_112-116.xml', '02937d122c86ce73319ef9975b58896fc1b491d1'] : ['log4j2_17-111.xml', 'dd2b723346a8dcd48e7f4d245f6bf09e98db9696']
  await download({ url: `https://piston-data.mojang.com/v1/objects/${sha1}/${file}`, sha1, path: join(dir, file) })
  return [`-Dlog4j.configurationFile=${file}`]
}

const freePort = (port: number) => new Promise<boolean>(ok => { const s = createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(port) })

/** Monde jetable des essais. */
const TRIAL = 'basalt-essai'

interface Live { status: HostLive['status']; child?: ChildProcess; since?: number; players: Set<string>; asked?: boolean; stopping?: boolean; broken?: boolean; opened?: Opened; timer?: NodeJS.Timeout; internet?: string; problem?: string; ready?: number; emptySince?: number; savedAt?: number; played?: boolean; trial?: boolean; asking?: { left: Set<string>; got: Map<string, string>; heard: () => void }; waiting: Set<(e: ReturnType<typeof readLine>) => void>; closed?: Promise<void> }
interface Options {
  root: string; instances: Instances; mojang: Mojang
  onLog: (id: string, lines: string[]) => void
  onChange: () => void
  onCrash: (id: string, d: Diagnosis | null) => void
  onPlayer?: (id: string, name: string, joined: boolean) => void
  logs: (id: string) => string[]
  /** Sauvegarde le monde pendant le jeu. */
  backup?: (id: string) => Promise<unknown>
  /** Rouvre le serveur après un plantage. */
  restart?: (id: string, why: string) => Promise<unknown>
  /** Le serveur se ferme tout seul : il n'y a plus personne. */
  onEmpty?: (id: string, minutes: number) => void
  open?: typeof openPort
}

/** Serveurs que le joueur héberge sur son ordinateur. Leur dossier se gère comme celui d'une instance. */
export class Hosting {
  private live = new Map<string, Live>()
  private restarts = new Map<string, { at: number; why: string }[]>()
  private ending = false
  private clock?: NodeJS.Timeout
  constructor(private o: Options) {}
  private dir = (id: string) => this.o.instances.gameDir(id)
  private file = (id: string, name: string) => join(this.dir(id), name)
  running = (id?: string) => id === undefined ? this.live.size > 0 : this.live.has(id)
  /** Ouvert, ou en train de s'ouvrir : ses fichiers ne doivent pas bouger. */
  idle(id: string) { if (this.live.has(id)) throw new Error("Arrête d'abord le serveur") }

  async list(): Promise<Host[]> {
    const home = homeAddress()
    return (await this.o.instances.hosts()).map(i => {
      const l = this.live.get(i.id), tail = i.host!.port === 25565 ? '' : `:${i.host!.port}`
      return { ...i, host: i.host!, live: { status: l?.status ?? 'stopped', since: l?.since, players: [...l?.players ?? []], home: home && `${home}${tail}`, internet: i.host!.address ?? (l?.internet && `${l.internet}${tail}`), problem: l?.problem, restarted: l && this.restarts.get(i.id)?.at(-1) } }
    })
  }
  async players(): Promise<number> { return [...this.live.values()].reduce((n, l) => n + l.players.size, 0) }

  async create(o: { name: string; mcVersion: string; loader: Instance['loader']; loaderVersion?: string; memoryMb: number; from?: string; world?: string; seed?: string; props: Record<string, string>; op?: { name: string; uuid: string }; step: Step }): Promise<Instance> {
    const { instances } = this.o, taken = (await instances.hosts()).map(h => h.host!.port)
    if (!/^\d/.test(o.mcVersion) || compareVersions(o.mcVersion, '1.7.10') < 0) throw new Error("Basalt n'héberge que Minecraft 1.7.10 et plus récent")
    let port = 25565
    while (taken.includes(port) || !await freePort(port)) if (++port > 25665) throw new Error('Aucun port libre sur cet ordinateur')
    const inst = await instances.create({ name: o.name, mcVersion: o.mcVersion, loader: o.loader, // Les vieux Forge ont une faille grave : on prend toujours le dernier conseillé.
      loaderVersion: o.loader === 'forge' && compareVersions(o.mcVersion, '1.18') < 0 ? undefined : o.loaderVersion, memoryMb: o.memoryMb, host: { port, world: 'world', internet: false, instanceId: o.from } })
    try {
      if (o.from) await this.copyFrom(o.from, inst.id, o.world, o.step)
      await writeFile(this.file(inst.id, 'eula.txt'), 'eula=true\n')
      await writeFile(this.file(inst.id, 'server.properties'), patchProps('', { ...o.props, 'level-seed': o.seed ?? '', ...(/^1\./.test(o.mcVersion) && compareVersions(o.mcVersion, '1.13') < 0 && { 'use-native-transport': 'false' }) }, o.mcVersion))
      // Sans ces listes, les vieilles versions remplissent la console d'erreurs à la première ouverture.
      for (const f of [...Object.values(FILES), 'banned-ips.json', 'usercache.json']) await writeFile(this.file(inst.id, f), '[]')
      if (o.op) await writeJson(this.file(inst.id, FILES.ops), [{ uuid: dashed(o.op.uuid.replaceAll('-', '')), name: o.op.name, level: 4, bypassesPlayerLimit: true }])
      return await instances.get(inst.id)
    } catch (e) { await instances.remove(inst.id); throw e }
  }

  /** Reprend les mods utiles à un serveur, leurs réglages et, si demandé, un monde. */
  private async copyFrom(from: string, id: string, world: string | undefined, step: Step) {
    const { instances } = this.o, src = await instances.get(from), dst = await instances.get(id)
    step('Copie des mods')(0, 0)
    if (src.loader === dst.loader && src.mcVersion === dst.mcVersion && src.loader !== 'vanilla') {
      const mods = src.content.filter(c => c.kind === 'mod' && c.enabled), sides = await serverSides(mods.flatMap(m => m.projectId && /^[\w-]+$/.test(m.projectId) ? [m.projectId] : []))
      const kept: typeof mods = []
      for (const m of mods) {
        const path = instances.contentPath(from, 'mod', m.file)
        if ((m.projectId && sides.get(m.projectId) === 'unsupported') || await clientOnly(path)) continue
        await mkdir(join(this.dir(id), 'mods'), { recursive: true })
        await cp(path, instances.contentPath(id, 'mod', m.file))
        kept.push(m)
      }
      await instances.update(id, i => { i.content = kept })
      for (const d of ['config', 'defaultconfigs', 'kubejs', 'scripts']) await cp(join(instances.gameDir(from), d), join(this.dir(id), d), { recursive: true }).catch(e => { if (e.code !== 'ENOENT') throw e })
    }
    if (!world) return
    step('Copie du monde')(0, 0)
    const w = instances.child(from, 'saves', world)
    if (!await exists(join(w, 'level.dat'))) throw new Error('Monde introuvable')
    await cp(w, instances.child(id, 'saves', 'world'), { recursive: true, filter: p => !p.endsWith('session.lock') })
  }

  private change(id: string, l: Live, status: Live['status']) { if (this.live.get(id) !== l) return; l.status = status; this.o.onChange() }

  /** `again` : relancé tout seul. `trial` : essai dans un monde jetable, pour chercher un mod qui plante. */
  async start(id: string, step: Step, { again = false, trial = false } = {}): Promise<void> {
    if (this.live.has(id)) throw new Error('Ce serveur est déjà ouvert')
    const l: Live = { status: 'preparing', players: new Set(), waiting: new Set(), trial }
    if (!again) this.restarts.delete(id)
    this.clock ??= setInterval(() => void this.tick(), 30_000).unref()
    this.live.set(id, l)
    this.o.onCrash(id, null)
    this.o.onChange()
    try {
      const { instances, root, mojang } = this.o, dir = this.dir(id)
      let inst = await instances.get(id)
      await this.sweep(id)
      const { port } = inst.host!, world = trial ? TRIAL : inst.host!.world
      if (!await freePort(port)) throw new Error(`Le port ${port} est déjà pris par un autre programme. Choisis un autre port dans les réglages du serveur.`)
      if (inst.loader !== 'vanilla' && !inst.loaderVersion) {
        const loaderVersion = await latestLoader(root, inst.loader, inst.mcVersion)
        inst = await instances.update(id, i => { i.loaderVersion = loaderVersion })
      }
      // Paper corrige ses failles au fil de l'eau : on suit sa dernière version, si on peut la joindre.
      else if (inst.loader === 'paper') {
        const loaderVersion = await latestLoader(root, 'paper', inst.mcVersion).catch(() => inst.loaderVersion!)
        if (loaderVersion !== inst.loaderVersion) inst = await instances.update(id, i => { i.loaderVersion = loaderVersion })
      }
      const { java, args } = await lock(`host:${id}`, () => serverSoftware({ root, mojang, inst, dir, step }))
      const safe = await shield(inst.mcVersion, inst.loader, dir)
      if (l.asked) return
      const child = spawn(java, [`-Xmx${inst.memoryMb}M`, `-Xms${Math.min(1024, inst.memoryMb)}M`, '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dsun.stdout.encoding=UTF-8', '-Dterminal.jline=false', '-Dterminal.ansi=false', ...safe, ...splitArgs(inst.jvmArgs),
        ...args, 'nogui', '--universe', 'saves', '--world', world, '--port', String(port)], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      l.child = child
      let done!: () => void
      l.closed = new Promise(ok => { done = ok })
      await new Promise<void>((ok, ko) => { child.once('spawn', ok); child.once('error', e => { done(); ko(new Error("Java n'a pas pu démarrer", { cause: e })) }) })
      child.on('error', () => {})
      child.stdin!.on('error', () => {})
      await writeFile(this.file(id, 'basalt.pid'), String(child.pid)).catch(() => {})
      for (const s of [child.stdout!, child.stderr!]) {
        let rest = ''
        s.setEncoding('utf8').on('data', (d: string) => {
          const all = (rest + d).split(/\r?\n/)
          rest = all.pop()!.slice(-10_000)
          const lines = all.filter(x => x.trim()).map(x => x.replace(/\x1b\[[\d;]*[A-Za-z]/g, '').replace(/^> /, ''))
          const shown = lines.filter(x => !this.reply(l, x))
          if (shown.length) { this.o.onLog(id, shown); for (const x of shown) this.hear(id, l, x) }
        })
      }
      child.once('close', code => { void this.closed(id, l, code).finally(done) })
      l.since = Date.now()
      this.change(id, l, 'starting')
      if (!trial) await instances.update(id, i => { i.lastPlayed = Date.now() })
    } finally { if (!l.child) { this.live.delete(id); this.o.onChange() } }
  }

  private hear(id: string, l: Live, line: string) {
    const e = readLine(line)
    if (e.ready && l.status === 'starting') {
      l.ready = l.emptySince = l.savedAt = Date.now()
      this.change(id, l, 'running')
      if (!l.trial) { void this.expose(id); void this.learn(id).catch(() => {}) }
    }
    if (e.join) { l.players.add(e.join); l.played = true }
    if (e.leave) { l.players.delete(e.leave); l.emptySince = Date.now() }
    // Certains serveurs plantés restent figés au lieu de se fermer.
    if (e.broken && !l.broken) { l.broken = true; const t = setTimeout(() => { if (this.live.get(id) === l) l.child?.kill('SIGKILL') }, 20_000); void l.closed?.then(() => clearTimeout(t)) }
    if (e.stopping) { l.stopping = true; this.change(id, l, 'stopping') }
    if (e.join || e.leave) this.o.onPlayer?.(id, (e.join ?? e.leave)!, !!e.join)
    if (e.join || e.leave) this.o.onChange()
    for (const w of l.waiting) w(e)
  }

  private async closed(id: string, l: Live, code: number | null) {
    await this.hide(l)
    await rm(this.file(id, 'basalt.pid'), { force: true }).catch(() => {})
    let again = ''
    if (!l.trial && !l.asked && (l.broken || !(l.stopping && code === 0))) {
      const inst = await this.o.instances.get(id).catch(() => null), lines = this.o.logs(id)
      if (inst) {
        const why = explainHost(lines, inst.host!.port), found = await diagnose(this.o.instances, inst, lines).catch(() => null)
        const crash = why ? { ...why, mods: why.vague ? found?.mods : undefined } : found?.vague && !found.mods?.length ? { vague: true, title: "Le serveur s'est arrêté à cause d'une erreur", details: ['La console contient le détail.'] } : found
        // Trois plantages en un quart d'heure : le relancer ne sert à rien.
        const recent = (this.restarts.get(id) ?? []).filter(r => Date.now() - r.at < 15 * 60_000)
        if (inst.host!.restart && l.ready && !this.ending && recent.length < 3 && this.o.restart) { again = crash?.title ?? "Le serveur s'est arrêté à cause d'une erreur"; this.restarts.set(id, [...recent, { at: Date.now(), why: again }]) }
        else this.o.onCrash(id, crash)
      }
    }
    this.live.delete(id)
    this.o.onChange()
    if (again) setTimeout(() => { if (!this.live.has(id) && !this.ending) void this.o.restart!(id, again).catch(() => {}) }, 2000)
  }

  /** Fait ce que le joueur a demandé de faire tout seul : sauvegarder, ou fermer un serveur vide. */
  async tick(now = Date.now()): Promise<void> {
    for (const [id, l] of this.live) {
      if (l.status !== 'running' || l.trial) continue
      const host = (await this.o.instances.get(id).catch(() => null))?.host
      if (!host) continue
      if (host.stopEmpty && !l.players.size && now - l.emptySince! >= host.stopEmpty * 60_000) { this.o.onEmpty?.(id, host.stopEmpty); void this.stop(id); continue }
      // Personne n'a joué depuis la dernière sauvegarde : rien n'a changé.
      if (host.backupEvery && l.played && now - l.savedAt! >= host.backupEvery * 60_000) { l.savedAt = now; l.played = l.players.size > 0; void this.o.backup?.(id).catch(() => {}) }
    }
  }

  /** Ouvre le serveur dans un monde jetable, et dit s'il démarre. */
  async trial(id: string, step: Step): Promise<'ok' | 'crash'> {
    const clear = async () => { for (const s of ['', '_nether', '_the_end']) await rm(this.o.instances.child(id, 'saves', TRIAL + s), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
    await clear()
    try {
      await this.start(id, step, { trial: true })
      const l = this.live.get(id)
      if (!l) return 'crash'
      const up = l.status === 'running' || await this.until(l, e => e.ready, 8 * 60_000)
      // Certains mods plantent juste après l'ouverture.
      if (up) await Promise.race([l.closed, new Promise(ok => setTimeout(ok, 5000))])
      const fine = up && this.live.get(id) === l && !l.broken
      await this.stop(id, !up)
      return fine ? 'ok' : 'crash'
    } finally { await clear() }
  }

  /** Après un arrêt brutal de Basalt, le serveur continue seul : on le ferme avant d'en rouvrir un. */
  private async sweep(id: string) {
    const pid = Number(await readFile(this.file(id, 'basalt.pid'), 'utf8').catch(() => ''))
    if (!pid) return
    const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
    if (alive()) {
      const ours = await (process.platform === 'win32' ? exec('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }).then(r => /javaw?\.exe/i.test(r.stdout))
        : exec('ps', ['-o', 'command=', '-p', String(pid)]).then(r => r.stdout.includes('--universe saves'))).catch(() => false)
      if (ours) { process.kill(pid); for (let i = 0; i < 60 && alive(); i++) await new Promise(ok => setTimeout(ok, 500)) }
    }
    await rm(this.file(id, 'basalt.pid'), { force: true })
  }

  command(id: string, text: string) {
    const l = this.live.get(id), t = text.replace(/[\r\n]+/g, ' ').trim().replace(/^\//, '')
    if (!l?.child || l.status === 'preparing') throw new Error("Le serveur n'est pas ouvert")
    if (!t) return
    l.child.stdin!.write(`${t}\n`)
  }

  /** Ferme le serveur en enregistrant le monde. `force` : tout de suite, sans attendre. */
  async stop(id: string, force = false): Promise<void> {
    const l = this.live.get(id)
    if (!l) return
    l.asked = true
    if (!l.child) return
    if (force) l.child.kill('SIGKILL')
    else if (l.status !== 'stopping') { l.child.stdin!.write('stop\n'); this.change(id, l, 'stopping') }
    await l.closed
  }
  /** Avant de quitter Basalt. */
  async stopAll(limit = 60_000): Promise<void> {
    this.ending = true
    await Promise.all([...this.live].map(async ([id, l]) => {
      const t = setTimeout(() => { l.child?.kill('SIGKILL') }, limit)
      await this.stop(id).finally(() => clearTimeout(t))
    }))
  }

  /** Attend une ligne du journal. Faux si elle ne vient pas. */
  private until(l: Live, test: (e: ReturnType<typeof readLine>) => unknown, ms: number): Promise<boolean> {
    return new Promise(ok => {
      const end = (r: boolean) => { clearTimeout(t); l.waiting.delete(on); ok(r) }, on = (e: ReturnType<typeof readLine>) => { if (test(e)) end(true) }
      const t = setTimeout(() => end(false), ms)
      l.waiting.add(on)
      void l.closed?.then(() => end(false))
    })
  }
  /** Suspend l'écriture du monde le temps de le copier, sans couper les joueurs. */
  async freeze<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const l = this.live.get(id)
    if (!l) return fn()
    if (l.status !== 'running') throw new Error("Attends que le serveur soit ouvert ou arrêté")
    return lock(`freeze:${id}`, async () => {
      this.command(id, 'save-off')
      try {
        const saved = this.until(l, e => e.saved, 60_000)
        // Les vieux Paper tournent en boucle sans fin avec « flush » : on leur laisse le temps de finir d'écrire.
        const { loader, mcVersion } = await this.o.instances.get(id), old = loader === 'paper' && /^1\./.test(mcVersion) && compareVersions(mcVersion, '1.13') < 0
        this.command(id, old ? 'save-all' : 'save-all flush')
        if (!await saved) throw new Error("Le serveur n'a pas réussi à enregistrer le monde")
        if (old) await new Promise(ok => setTimeout(ok, 5000))
        return await fn()
      } finally { if (this.live.get(id) === l && l.status === 'running') this.command(id, 'save-on') }
    })
  }

  /* --- Règles du monde --- */

  /** Garde pour elle les réponses aux questions posées par Basalt : la console reste lisible. */
  private reply(l: Live, line: string): boolean {
    const t = l.asking && message(line)?.replace(/^System chat: /, '')
    if (!t) return false
    const r = readRule(t)
    if (r && l.asking!.left.delete(r[0])) { l.asking!.got.set(r[0], r[1]); l.asking!.heard(); return true }
    if (/^(Unknown|Incorrect argument|No game rule called|Can't find element)|<--\[HERE\]$/.test(t)) { l.asking!.heard(); return true }
    return false
  }
  /** Applique les règles choisies serveur fermé, puis lit celles du monde. */
  private learn(id: string): Promise<Record<string, string>> {
    return lock(`rules:${id}`, async () => {
      const l = this.live.get(id), { mcVersion: mc, host } = await this.o.instances.get(id)
      if (l?.status !== 'running') return { ...host!.rules, ...host!.pending }
      const pending = Object.entries(host!.pending ?? {})
      for (const [k, v] of pending) this.command(id, `gamerule ${ruleName(k, mc)} ${v}`)
      const names = new Map(Object.keys(RULES).map(k => [ruleName(k, mc), k]))
      const got = await new Promise<Map<string, string>>(ok => {
        const asking = { left: new Set(names.keys()), got: new Map<string, string>(), heard: () => { clearTimeout(t); t = setTimeout(end, asking.left.size ? 700 : 0) } }
        const end = () => { clearTimeout(t); if (l.asking === asking) l.asking = undefined; ok(asking.got) }
        let t = setTimeout(end, 4000)
        l.asking = asking
        for (const n of names.keys()) this.command(id, `gamerule ${n}`)
      })
      const rules = Object.fromEntries([...got].map(([n, v]) => [names.get(n)!, v]))
      await this.o.instances.update(id, i => { if (Object.keys(rules).length) i.host!.rules = rules; for (const [k, v] of pending) if (i.host!.pending?.[k] === v) delete i.host!.pending[k] })
      return rules
    })
  }
  async rules(id: string): Promise<Record<string, string> | null> {
    const l = this.live.get(id)
    if (l?.status === 'running') return this.learn(id)
    const { host } = await this.o.instances.get(id)
    return host!.rules ? { ...host!.rules, ...host!.pending } : null
  }
  async setRule(id: string, rule: string, value: string): Promise<void> {
    if (!Object.hasOwn(RULES, rule) || !/^(true|false|\d{1,4})$/.test(value)) throw new Error('Règle inconnue')
    const live = this.live.get(id)?.status === 'running', { mcVersion } = await this.o.instances.get(id)
    if (live) this.command(id, `gamerule ${ruleName(rule, mcVersion)} ${value}`)
    await this.o.instances.update(id, i => { if (live) i.host!.rules = { ...i.host!.rules, [rule]: value }; else i.host!.pending = { ...i.host!.pending, [rule]: value } })
  }

  /* --- Internet --- */

  private async hide(l: Live) {
    clearInterval(l.timer)
    const o = l.opened
    l.opened = l.internet = undefined
    await o?.close().catch(() => {})
  }
  /** Ouvre la box si le joueur l'a demandé, et referme sinon. */
  async expose(id: string): Promise<void> {
    await lock(`expose:${id}`, async () => {
      const l = this.live.get(id), { host } = await this.o.instances.get(id)
      if (!l || l.status !== 'running') return
      await this.hide(l)
      l.problem = undefined
      this.o.onChange()
      if (host!.internet) try {
        const o = await (this.o.open ?? openPort)(host!.port)
        if (this.live.get(id) !== l || l.status !== 'running') { await o.close().catch(() => {}); return }
        l.opened = o; l.internet = o.ip
        l.timer = setInterval(() => { o.renew().catch(() => {}) }, 3600_000)
      } catch (e) { l.problem = (e as Error).message }
      this.o.onChange()
    })
  }

  /* --- Réglages --- */

  async props(id: string): Promise<Record<string, string>> {
    const all = parseProps(await readFile(this.file(id, 'server.properties'), 'utf8').catch(() => ''))
    return Object.fromEntries(Object.entries(all).filter(([k]) => !HIDDEN.test(k)))
  }
  async saveProps(id: string, patch: Record<string, string>): Promise<void> {
    const { mcVersion } = await this.o.instances.get(id), clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(patch)) if (/^[\w.-]{1,60}$/.test(k) && !HIDDEN.test(k)) clean[k] = String(v).slice(0, 2000)
    await lock(`props:${id}`, async () => {
      const text = await readFile(this.file(id, 'server.properties'), 'utf8').catch(() => '')
      await writeFile(this.file(id, 'server.properties'), patchProps(text, clean, mcVersion))
    })
    // La liste des invités s'applique tout de suite ; le reste, au prochain démarrage.
    if ('white-list' in clean && this.live.get(id)?.status === 'running') this.command(id, `whitelist ${clean['white-list'] === 'true' ? 'on' : 'off'}`)
  }
  async setHost(id: string, p: Partial<HostInfo>): Promise<void> {
    const minutes = (n?: number) => n === undefined ? undefined : Number.isFinite(n) ? Math.min(1440, Math.max(0, Math.round(n))) : 0
    const { instances } = this.o, address = p.address?.trim()
    if (address && !parseServer(address)) throw new Error('Adresse de serveur invalide. Exemple : play.exemple.fr')
    if (p.port !== undefined || p.world !== undefined) this.idle(id)
    if (p.port !== undefined && !(Number.isInteger(p.port) && p.port >= 1024 && p.port <= 65535)) throw new Error('Le port doit être un nombre entre 1024 et 65535')
    if (p.port !== undefined && (await instances.hosts()).some(h => h.id !== id && h.host!.port === p.port)) throw new Error('Un autre de tes serveurs utilise déjà ce port')
    if (p.world !== undefined && !await exists(join(instances.child(id, 'saves', p.world), 'level.dat'))) throw new Error('Monde introuvable')
    await instances.update(id, i => { Object.assign(i.host!, Object.fromEntries(Object.entries({ port: p.port, world: p.world, internet: p.internet === undefined ? undefined : p.internet === true, instanceId: p.instanceId, restart: p.restart === undefined ? undefined : p.restart === true, backupEvery: minutes(p.backupEvery), stopEmpty: minutes(p.stopEmpty) }).filter(([, v]) => v !== undefined))); if (address !== undefined) i.host!.address = address || undefined; if (p.world !== undefined) i.host!.rules = i.host!.pending = undefined })
    if (p.internet !== undefined) void this.expose(id).catch(() => {})
  }

  /* --- Joueurs --- */

  private entries = (id: string, f: keyof typeof FILES): Promise<Entry[]> => readFile(this.file(id, FILES[f]), 'utf8').then(s => (JSON.parse(s) as Entry[]).filter(e => typeof e?.name === 'string'), () => [])
  async people(id: string): Promise<HostPlayers> {
    const [ops, whitelist, banned, props] = await Promise.all([this.entries(id, 'ops'), this.entries(id, 'whitelist'), this.entries(id, 'banned'), this.props(id)])
    const known = await readFile(this.file(id, 'usercache.json'), 'utf8').then(s => (JSON.parse(s) as Entry[]).map(e => e.name), () => [])
    const names = (l: Entry[]) => l.map(e => e.name).sort((a, b) => a.localeCompare(b))
    return { ops: names(ops), whitelist: names(whitelist), banned: banned.map(b => ({ name: b.name, reason: b.reason })), known: known.filter(n => typeof n === 'string'), closed: props['white-list'] === 'true' }
  }
  async player(id: string, action: PlayerAction, name: string, reason = ''): Promise<void> {
    if (!NAME.test(name)) throw new Error("Ce nom de joueur n'est pas valable")
    const l = this.live.get(id), why = reason.replace(/[\r\n]+/g, ' ').trim().slice(0, 100)
    const commands: Record<PlayerAction, string> = { op: `op ${name}`, deop: `deop ${name}`, allow: `whitelist add ${name}`, disallow: `whitelist remove ${name}`, ban: `ban ${name} ${why}`.trim(), pardon: `pardon ${name}`, kick: `kick ${name} ${why}`.trim() }
    if (!commands[action]) throw new Error('Action inconnue')
    if (l?.status === 'running') {
      const f = action === 'op' || action === 'deop' ? 'ops' : action === 'allow' || action === 'disallow' ? 'whitelist' : 'banned', before = JSON.stringify(await this.entries(id, f))
      this.command(id, commands[action])
      if (action === 'kick') return
      // Le serveur écrit son fichier après avoir trouvé le joueur chez Mojang.
      for (let i = 0; i < 30; i++) { await new Promise(ok => setTimeout(ok, 100)); if (JSON.stringify(await this.entries(id, f)) !== before) return }
      if (!(await this.entries(id, f)).some(e => e.name.toLowerCase() === name.toLowerCase()) && ['op', 'allow', 'ban'].includes(action)) throw new Error(`Minecraft ne connaît pas de joueur nommé « ${name} »`)
      return
    }
    if (l) throw new Error("Attends que le serveur soit ouvert ou arrêté")
    if (action === 'kick') throw new Error("Le serveur n'est pas ouvert")
    await lock(`players:${id}`, async () => {
      const f = action === 'op' || action === 'deop' ? 'ops' : action === 'allow' || action === 'disallow' ? 'whitelist' : 'banned'
      const list = (await this.entries(id, f)).filter(e => e.name.toLowerCase() !== name.toLowerCase())
      if (action === 'op' || action === 'allow' || action === 'ban') {
        const who = await getJson<{ id: string; name: string }>(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${name}`).catch(e => { throw e instanceof HttpError && e.status === 404 ? new Error(`Minecraft ne connaît pas de joueur nommé « ${name} »`) : e })
        const now = `${new Date().toISOString().slice(0, 19).replace('T', ' ')} +0000`
        list.push({ uuid: dashed(who.id), name: who.name, ...(action === 'op' ? { level: 4, bypassesPlayerLimit: false } : action === 'ban' ? { created: now, source: 'Basalt', expires: 'forever', reason: why || 'Banned by an operator.' } : {}) } as Entry)
      }
      await writeJson(this.file(id, FILES[f]), list)
    })
  }

  /** Mémoire vraiment utilisée, en Mo. */
  async memory(id: string): Promise<number | null> {
    const pid = this.live.get(id)?.child?.pid
    if (!pid) return null
    try {
      const kb = process.platform === 'win32' ? Number((await exec('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true })).stdout.trim().split('","').pop()!.replace(/\D/g, ''))
        : Number((await exec('ps', ['-o', 'rss=', '-p', String(pid)])).stdout.trim())
      const mb = Math.round(kb / 1024)
      return mb > 0 && mb < totalmem() / 1048576 ? mb : null
    } catch { return null }
  }
}

/** Ce que Modrinth dit de l'utilité de chaque mod sur un serveur. */
async function serverSides(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const list = await getJson<{ id: string; server_side: string }[]>(`https://api.modrinth.com/v2/projects?${new URLSearchParams({ ids: JSON.stringify(ids.slice(i, i + 100)) })}`)
    for (const p of list) out.set(p.id, p.server_side)
  }
  return out
}
/** Le mod dit lui-même qu'il ne sert qu'à l'écran du joueur. */
async function clientOnly(jar: string): Promise<boolean> {
  let only = false
  await readZip(jar, n => n === 'fabric.mod.json' || n === 'quilt.mod.json' ? b => { try { const j = JSON.parse(b.toString().replace(/[\x00-\x1f]/g, ' ')); only ||= (j.environment ?? j.minecraft?.environment) === 'client' } catch { /* fiche mal écrite */ } }
    : /^META-INF\/(neoforge\.)?mods\.toml$/.test(n) ? b => { only ||= /^\s*clientSideOnly\s*=\s*true/m.test(b.toString()) } : null).catch(() => {})
  return only
}
