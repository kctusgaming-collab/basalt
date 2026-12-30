import { randomUUID } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'

export interface Activity { details: string; state: string; start: number }

/** Endroits où Discord attend les autres programmes de l'ordinateur. */
export function discordPaths(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const n = Array.from({ length: 10 }, (_, i) => `discord-ipc-${i}`)
  if (platform === 'win32') return n.map(x => `\\\\?\\pipe\\${x}`)
  const dir = env.XDG_RUNTIME_DIR || env.TMPDIR || '/tmp'
  return ['', ...platform === 'linux' ? ['app/com.discordapp.Discord', 'snap.discord'] : []].flatMap(d => n.map(x => join(dir, d, x)))
}
export function discordFrame(op: number, data: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(data)), head = Buffer.alloc(8)
  head.writeInt32LE(op, 0); head.writeInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}
/** Discord refuse les textes d'un seul caractère ou de plus de 128. */
const text = (s: string) => s.slice(0, 120).padEnd(2)

/** Statut « Joue à… » dans Discord. Sans Discord ouvert, il ne se passe rien. */
export class Discord {
  private socket: Socket | null = null
  private ready = false
  private busy = false
  private want: Activity | null = null
  private shown = ''
  private timer: NodeJS.Timeout | null = null
  constructor(private clientId: string, private paths = discordPaths(), private wait = 60_000) {}

  set(a: Activity | null) {
    if (!this.clientId || JSON.stringify(a) === JSON.stringify(this.want)) return
    this.want = a
    if (this.ready) this.send(); else if (a) void this.open()
    if (!a && this.timer) { clearTimeout(this.timer); this.timer = null }
  }
  close() { this.want = null; if (this.timer) clearTimeout(this.timer); this.socket?.destroy(); this.socket = null; this.ready = false }

  private send() {
    const key = JSON.stringify(this.want)
    if (key === this.shown) return
    this.shown = key
    const a = this.want
    this.socket?.write(discordFrame(1, { cmd: 'SET_ACTIVITY', nonce: randomUUID(), args: { pid: process.pid, ...(a && { activity: { details: text(a.details), state: text(a.state), timestamps: { start: a.start } } }) } }))
  }
  private async open() {
    if (this.busy || this.socket) return
    this.busy = true
    for (const path of this.paths) {
      const s = await new Promise<Socket | null>(ok => { const s = connect(path); s.once('connect', () => ok(s)); s.once('error', () => ok(null)) })
      if (!s) continue
      this.listen(s)
      break
    }
    this.busy = false
    if (!this.socket) this.later()
  }
  /** Discord s'ouvre parfois après le jeu. */
  private later() { if (this.want && !this.timer) this.timer = setTimeout(() => { this.timer = null; if (this.want) void this.open() }, this.wait) }
  private listen(s: Socket) {
    this.socket = s
    let left: Buffer = Buffer.alloc(0)
    s.on('error', () => {})
    s.on('close', () => { if (this.socket === s) { this.socket = null; this.ready = false; this.shown = ''; this.later() } })
    s.on('data', (d: Buffer) => {
      left = Buffer.concat([left, d])
      while (left.length >= 8) {
        const op = left.readInt32LE(0), size = left.readInt32LE(4)
        if (size < 0 || size > 1024 ** 2) return void s.destroy()
        if (left.length < 8 + size) return
        const body = left.subarray(8, 8 + size)
        left = left.subarray(8 + size)
        if (op === 3) { const h = Buffer.alloc(8); h.writeInt32LE(4, 0); h.writeInt32LE(size, 4); s.write(Buffer.concat([h, body])) }
        else if (op === 2) return void s.destroy()
        else if (op === 1 && !this.ready) { try { if (JSON.parse(body.toString('utf8')).evt === 'READY') { this.ready = true; this.send() } } catch { return void s.destroy() } }
      }
    })
    s.write(discordFrame(0, { v: 1, client_id: this.clientId }))
  }
}
