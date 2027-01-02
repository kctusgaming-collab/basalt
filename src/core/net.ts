import { Cancelled, checkStop, stopSignal } from './cancel'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { version } from '../../package.json'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>
let fetcher: Fetch = (u, i) => fetch(u, i)
/** Electron fournit sa propre fonction, qui respecte le proxy du système. */
export const setFetch = (f: Fetch) => { fetcher = f }

export const USER_AGENT = `basalt-launcher/${version}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export class HttpError extends Error {
  constructor(public status: number, public url: string, public body = '') {
    super(`Le serveur ${new URL(url).host} a répondu ${status}`)
  }
}

export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  checkStop()
  const stop = stopSignal(), limit = init.signal ?? AbortSignal.timeout(30_000)
  try {
    return await fetcher(url, {
      ...init,
      signal: stop ? AbortSignal.any([limit, stop]) : limit,
      headers: { 'User-Agent': USER_AGENT, ...(init.headers as Record<string, string>) },
    })
  } catch (e) {
    checkStop()
    throw new Error(`Impossible de joindre ${new URL(url).host}. Vérifie ta connexion internet.`, { cause: e })
  }
}

/** Les serveurs Maven des loaders répondent parfois 404 à tort quand ils sont surchargés : on insiste, une trentaine de secondes. */
function again(e: unknown, url: string, attempt: number, tries: number): boolean {
  if (!(e instanceof HttpError)) return attempt < tries
  if (e.status === 404 && new URL(url).hostname.startsWith('maven.')) return attempt < 6
  return (e.status === 429 || e.status >= 500) && attempt < tries
}

async function get<T>(url: string, read: (r: Response) => Promise<T>, init?: RequestInit): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await request(url, init)
      if (!res.ok) throw new HttpError(res.status, url, await res.text())
      return await read(res)
    } catch (e) {
      checkStop()
      if (!again(e, url, attempt, 2)) throw e
      await sleep(500 * 2 ** attempt)
    }
  }
}
export const getJson = <T>(url: string, init?: RequestInit): Promise<T> => get(url, r => r.json() as Promise<T>, init)
export const getText = (url: string): Promise<string> => get(url, r => r.text())

export interface Download {
  url: string
  path: string
  sha1?: string
  sha512?: string
  sha256?: string
  size?: number
  executable?: boolean
  headers?: Record<string, string>
  onBytes?: (received: number) => void
}

export const exists = (p: string) => stat(p).then(s => s, () => null)

/** Télécharge vers un fichier temporaire, vérifie l'empreinte, puis renomme. */
export async function download(d: Download): Promise<void> {
  const present = await exists(d.path)
  if (present && (d.size === undefined || present.size === d.size)) return
  await mkdir(dirname(d.path), { recursive: true })
  for (let attempt = 0; ; attempt++) {
    const tmp = `${d.path}.${randomBytes(4).toString('hex')}.part`
    try {
      const res = await request(d.url, { signal: AbortSignal.timeout(10 * 60_000), cache: 'no-store', headers: d.headers })
      if (!res.ok || !res.body) throw new HttpError(res.status, d.url)
      const algo = d.sha512 ? 'sha512' : d.sha256 ? 'sha256' : 'sha1'
      const hash = createHash(algo)
      let received = 0
      const tap = new Transform({ transform(c, _e, cb) { hash.update(c); d.onBytes?.(received += c.length); cb(null, c) } })
      await pipeline(Readable.fromWeb(res.body as any), tap, createWriteStream(tmp, { mode: d.executable ? 0o755 : 0o644 }), { signal: stopSignal() })
      const expected = d.sha512 ?? d.sha256 ?? d.sha1
      if (expected && hash.digest('hex') !== expected.toLowerCase()) {
        throw new Error(`Fichier corrompu pendant le téléchargement : ${d.url.split('/').pop()}`)
      }
      await rename(tmp, d.path)
      return
    } catch (e) {
      await rm(tmp, { force: true })
      checkStop()
      if (!again(e, d.url, attempt, 3)) throw e
      await sleep(500 * 2 ** attempt)
    }
  }
}

export type Progress = (done: number, total: number) => void

export async function downloadAll(list: Download[], progress?: Progress, parallel = 16): Promise<void> {
  const unique = [...new Map(list.map(d => [d.path, d])).values()]
  let next = 0, done = 0, failed = false
  progress?.(0, unique.length)
  await Promise.all(Array.from({ length: Math.min(parallel, unique.length) }, async () => {
    while (next < unique.length && !failed) {
      try { checkStop(); await download(unique[next++]) } catch (e) { failed = true; throw e }
      progress?.(++done, unique.length)
    }
  }))
}

/** Donnée récupérée en ligne, avec la copie locale en secours sans connexion. */
export async function cached<T>(path: string, immutable: boolean, load: () => Promise<T>): Promise<T> {
  const read = async () => JSON.parse(await readFile(path, 'utf8')) as T
  if (immutable) { try { return await read() } catch { /* pas encore en cache */ } }
  try {
    const data = await load()
    await writeJson(path, data)
    return data
  } catch (e) {
    if (e instanceof Cancelled) throw e
    try { return await read() } catch { throw e }
  }
}
export const cachedJson = <T>(url: string, path: string, immutable = false): Promise<T> => cached(path, immutable, () => getJson<T>(url))

export async function writeJson(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = `${path}.${randomBytes(4).toString('hex')}.part`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  await rename(tmp, path)
}

const locks = new Map<string, Promise<unknown>>()
/** Exécute les opérations portant la même clé l'une après l'autre. */
export function lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const stop = stopSignal()
  let begun = false
  const go = () => { checkStop(); begun = true; return fn() }
  const run = (locks.get(key) ?? Promise.resolve()).then(go, go)
  const tail = run.catch(() => {})
  locks.set(key, tail)
  void tail.then(() => { if (locks.get(key) === tail) locks.delete(key) })
  if (!stop) return run
  // Encore dans la file : inutile d'attendre son tour pour s'arrêter.
  return new Promise<T>((ok, ko) => {
    const leave = () => { if (!begun) ko(new Cancelled()) }
    stop.addEventListener('abort', leave, { once: true })
    run.then(ok, ko).finally(() => stop.removeEventListener('abort', leave))
  })
}
