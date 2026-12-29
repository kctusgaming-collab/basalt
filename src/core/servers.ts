import { randomBytes } from 'node:crypto'
import { resolveSrv } from 'node:dns/promises'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import type { Server, ServerStatus } from '../shared/types'
import { parseServer } from './launch'
import { exists, lock, writeJson } from './net'

/* --- État d'un serveur : la même question que pose Minecraft dans son menu Multijoueur. --- */

const varint = (n: number) => { const out: number[] = []; n >>>= 0; do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b) } while (n); return Buffer.from(out) }
/** Lit un nombre de taille variable. Null s'il manque des octets. */
function readVarint(b: Buffer, at: number): [value: number, next: number] | null {
  let v = 0
  for (let i = 0; i < 5; i++) { if (at + i >= b.length) return null; v |= (b[at + i] & 127) << 7 * i; if (!(b[at + i] & 128)) return [v >>> 0, at + i + 1] }
  throw new Error('Réponse illisible')
}
const packet = (...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([varint(body.length), body]) }

/** Texte d'un message Minecraft, sans ses couleurs. */
export function plainText(t: unknown, depth = 0): string {
  if (typeof t === 'string') return t.replace(/§./g, '')
  if (!t || typeof t !== 'object' || depth > 20) return ''
  if (Array.isArray(t)) return t.map(x => plainText(x, depth + 1)).join('')
  const c = t as { text?: unknown; translate?: unknown; extra?: unknown }
  return plainText(c.text ?? c.translate ?? '', depth + 1) + plainText(c.extra ?? '', depth + 1)
}

const count = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0

/** Demande à un serveur s'il est ouvert. Ne lève jamais d'erreur : un serveur fermé est une réponse. */
export async function pingServer(address: string, timeout = 6000): Promise<ServerStatus> {
  const to = parseServer(address)
  if (!to) return { online: false }
  let host = to.host, port = Number(to.port)
  // Sans port, l'adresse peut renvoyer ailleurs, comme pour beaucoup de grands serveurs.
  if (!address.includes(':')) await Promise.race([resolveSrv(`_minecraft._tcp.${host}`), new Promise<never>((_, ko) => setTimeout(ko, 2500))]).then(([r]) => { if (r) { host = r.name; port = r.port } }, () => {})
  return new Promise(ok => {
    const s = connect({ host, port }), start = Date.now()
    let got: Buffer = Buffer.alloc(0), ping = 0
    const end = (r: ServerStatus) => { clearTimeout(timer); s.destroy(); ok(r) }
    const timer = setTimeout(() => end({ online: false }), timeout)
    s.on('error', () => end({ online: false }))
    s.on('close', () => end({ online: false }))
    s.on('connect', () => {
      ping = Date.now() - start
      const name = Buffer.from(to.host), p = Buffer.alloc(2)
      p.writeUInt16BE(port)
      s.write(Buffer.concat([packet(varint(0), varint(-1), varint(name.length), name, p, varint(1)), packet(varint(0))]))
    })
    s.on('data', d => {
      got = Buffer.concat([got, d as Buffer])
      try {
        if (got.length > 1024 ** 2) throw new Error('Réponse illisible')
        const size = readVarint(got, 0)
        if (!size || got.length < size[1] + size[0]) return
        const id = readVarint(got, size[1])!, length = readVarint(got, id[1])!
        const r = JSON.parse(got.toString('utf8', length[1], length[1] + length[0]))
        end({
          online: true, ping, players: count(r.players?.online), max: count(r.players?.max), version: plainText(r.version?.name).slice(0, 60),
          motd: plainText(r.description).replace(/[ \t]+/g, ' ').split('\n').map(l => l.trim()).filter(Boolean).join('\n').slice(0, 300),
          icon: typeof r.favicon === 'string' && /^data:image\/png;base64,[\w+/=\s]+$/.test(r.favicon) && r.favicon.length < 200_000 ? r.favicon : undefined,
        })
      } catch { end({ online: false }) }
    })
  })
}

/* --- servers.dat : la liste du menu Multijoueur, au format NBT. --- */

type Tag = [type: number, value: unknown]
type Compound = Map<string, Tag>
/** Les textes restent en octets bruts (latin1) : on les réécrit exactement comme on les a lus. */
export function readNbt(b: Buffer): Compound {
  let at = 0
  const num = (n: number) => { const v = b.subarray(at, at + n); if (v.length < n) throw new Error('NBT illisible'); at += n; return v }
  const text = () => num(num(2).readUInt16BE()).toString('latin1')
  const value = (type: number, depth: number): unknown => {
    if (depth > 64) throw new Error('NBT illisible')
    switch (type) {
      case 1: return num(1)
      case 2: return num(2)
      case 3: case 5: return num(4)
      case 4: case 6: return num(8)
      case 7: case 11: case 12: { const n = num(4), size = n.readInt32BE() * (type === 7 ? 1 : type === 11 ? 4 : 8); if (size < 0) throw new Error('NBT illisible'); return Buffer.concat([n, num(size)]) }
      case 8: return text()
      case 9: { const of = num(1)[0], n = num(4).readInt32BE(), items: unknown[] = []; for (let i = 0; i < n; i++) items.push(value(of, depth + 1)); return { of, items } }
      case 10: { const c: Compound = new Map(); for (;;) { const t = num(1)[0]; if (!t) return c; const name = text(); c.set(name, [t, value(t, depth + 1)]) } }
      default: throw new Error('NBT illisible')
    }
  }
  if (num(1)[0] !== 10) throw new Error('NBT illisible')
  text()
  return value(10, 0) as Compound
}
export function writeNbt(root: Compound): Buffer {
  const out: Buffer[] = []
  const text = (s: string) => { const d: Buffer = Buffer.from(s, 'latin1'), n = Buffer.alloc(2); n.writeUInt16BE(d.length); out.push(n, d) }
  const value = (type: number, v: unknown): void => {
    if (type === 8) text(v as string)
    else if (type === 9) { const l = v as { of: number; items: unknown[] }, n = Buffer.alloc(5); n[0] = l.items.length ? l.of : 0; n.writeInt32BE(l.items.length, 1); out.push(n); for (const i of l.items) value(l.of, i) }
    else if (type === 10) { for (const [name, [t, x]] of v as Compound) { out.push(Buffer.from([t])); text(name); value(t, x) } out.push(Buffer.from([0])) }
    else out.push(v as Buffer)
  }
  out.push(Buffer.from([10])); text(''); value(10, root)
  return Buffer.concat(out)
}
const utf = (s: unknown) => typeof s === 'string' ? Buffer.from(s, 'latin1').toString('utf8') : ''
const raw = (s: string) => Buffer.from(s, 'utf8').toString('latin1')
const entries = (root: Compound): Compound[] => { const l = root.get('servers')?.[1] as { of: number; items: Compound[] } | undefined; return l?.of === 10 ? l.items : [] }

/** Serveurs enregistrés dans Minecraft pour ce dossier de jeu. */
export async function gameServers(gameDir: string): Promise<{ name: string; address: string }[]> {
  try {
    return entries(readNbt(await readFile(join(gameDir, 'servers.dat')))).filter(c => !(c.get('hidden')?.[1] as Buffer | undefined)?.[0])
      .map(c => ({ name: plainText(utf(c.get('name')?.[1])), address: utf(c.get('ip')?.[1]) })).filter(s => parseServer(s.address))
  } catch { return [] }
}

const same = (a: string, b: string) => { const x = parseServer(a), y = parseServer(b); return !!x && !!y && x.host.toLowerCase() === y.host.toLowerCase() && x.port === y.port }

/** Met le serveur en tête du menu Multijoueur. Une liste illisible n'est pas touchée. */
export async function addGameServer(gameDir: string, s: { name: string; address: string }): Promise<void> {
  const path = join(gameDir, 'servers.dat')
  let root: Compound = new Map()
  if (await exists(path)) {
    try { root = readNbt(await readFile(path)) } catch { return }
    if (entries(root).some(c => same(utf(c.get('ip')?.[1]), s.address))) return
    await copyFile(path, `${path}_old`)
  }
  const entry: Compound = new Map([['name', [8, raw(s.name)]], ['ip', [8, raw(s.address)]]])
  root.set('servers', [9, { of: 10, items: [entry, ...entries(root)] }])
  await writeFile(path, writeNbt(root))
}

/** Serveurs préférés du joueur, communs à toutes ses instances. */
export class Servers {
  constructor(private root: string) {}
  private file = () => join(this.root, 'servers.json')
  list = (): Promise<Server[]> => readFile(this.file(), 'utf8').then(s => JSON.parse(s) as Server[]).catch(() => [])
  private change = <T>(fn: (l: Server[]) => [Server[], T]) => lock(`servers:${this.root}`, async () => { const [l, r] = fn(await this.list()); await writeJson(this.file(), l); return r })
  /** Crée ou modifie un serveur. */
  save(o: Partial<Server>): Promise<Server> {
    return this.change(l => {
      const now = l.find(s => s.id === o.id), address = (o.address ?? now?.address ?? '').trim()
      if (o.id && !now) throw new Error('Serveur inconnu')
      if (!parseServer(address)) throw new Error('Adresse de serveur invalide. Exemple : play.exemple.fr')
      if (l.some(s => s !== now && same(s.address, address))) throw new Error('Ce serveur est déjà dans ta liste')
      const s: Server = { id: now?.id ?? randomBytes(6).toString('hex'), name: o.name?.trim().slice(0, 40) || now?.name || address, address, instanceId: o.instanceId ?? now?.instanceId,
        alertOpen: (o.alertOpen ?? now?.alertOpen) || undefined, alertPlayers: 'alertPlayers' in o ? Math.min(100_000, Math.max(0, Math.floor(Number(o.alertPlayers) || 0))) || undefined : now?.alertPlayers }
      return [now ? l.map(x => x === now ? s : x) : [...l, s], s]
    })
  }
  /** Serveur d'une invitation : ajouté à la liste, ou relié à la nouvelle instance s'il y était déjà. */
  async invite(s: { name: string; address: string }, instanceId: string): Promise<Server> {
    const known = (await this.list()).find(x => same(x.address, s.address))
    return this.save(known ? { id: known.id, instanceId } : { ...s, instanceId })
  }
  remove = (id: string) => this.change(l => [l.filter(s => s.id !== id), undefined])
  /** Reprend les serveurs déjà enregistrés dans Minecraft. Renvoie combien sont nouveaux. */
  async take(games: { id: string; dir: string }[]): Promise<number> {
    const found = (await Promise.all(games.map(async g => (await gameServers(g.dir)).map(s => ({ ...s, instanceId: g.id }))))).flat()
    return this.change(l => {
      const fresh: Server[] = []
      for (const s of found) if (![...l, ...fresh].some(x => same(x.address, s.address))) fresh.push({ id: randomBytes(6).toString('hex'), name: s.name.slice(0, 40) || s.address, address: s.address, instanceId: s.instanceId })
      return [[...l, ...fresh], fresh.length]
    })
  }
}
