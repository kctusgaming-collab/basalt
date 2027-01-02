import { checkStop, stopSignal } from './cancel'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import yauzl from 'yauzl'
import yazl from 'yazl'

/** Résout un chemin venu d'une archive en refusant toute sortie du dossier. */
export function safeJoin(root: string, path: string): string {
  const clean = path.replaceAll('\\', '/')
  const full = resolve(root, clean)
  const rel = relative(resolve(root), full)
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || /^[a-z]:/i.test(clean) || clean.startsWith('/')) {
    throw new Error(`Chemin interdit dans l'archive : ${path}`)
  }
  return full
}

/** Pour chaque entrée, `pick` renvoie un chemin de destination, un tampon à remplir, ou null. `check` : refuse un fichier abîmé pendant une copie. */
export function readZip(file: string, pick: (name: string, size: number) => string | ((b: Buffer) => void) | null, check = false): Promise<void> {
  return new Promise((ok, ko) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return ko(new Error('Archive illisible', { cause: err }))
      const fail = (e: unknown) => { zip.close(); ko(e) }
      zip.on('error', fail)
      zip.on('end', () => ok())
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          const target = entry.fileName.endsWith('/') ? null : pick(entry.fileName, entry.uncompressedSize)
          if (!target) return zip.readEntry()
          zip.openReadStream(entry, async (e, stream) => {
            if (e || !stream) return fail(e)
            try {
              if (typeof target === 'string') {
                await mkdir(dirname(target), { recursive: true })
                let crc = 0
                if (!check) await pipeline(stream, createWriteStream(target))
                else await pipeline(stream, new Transform({ transform(c, _e, next) { crc = crc32(c, crc); next(null, c) } }), createWriteStream(target))
                if (check && crc !== entry.crc32) throw new Error("Ce fichier a été abîmé pendant la copie. Recopie-le, ou refais l'export.")
              } else {
                const parts: Buffer[] = []
                for await (const c of stream) parts.push(c as Buffer)
                target(Buffer.concat(parts))
              }
              zip.readEntry()
            } catch (x) { fail(x) }
          })
        } catch (x) { fail(x) }
      })
      zip.readEntry()
    })
  })
}

/** Contenu en mémoire, ou fichier/dossier du disque (ignoré s'il n'existe pas). */
export type ZipEntry = { name: string; data: Buffer } | { name: string; path: string; /** Déjà compressé : rangé tel quel, bien plus vite. */ store?: boolean }

export async function writeZip(out: string, entries: ZipEntry[], progress?: (bytes: number) => void): Promise<void> {
  // Windows refuse de « créer » la racine d'une clé USB, même si elle existe déjà.
  if (!await stat(dirname(out)).catch(() => null)) await mkdir(dirname(out), { recursive: true })
  const zip = new yazl.ZipFile()
  const add = async (name: string, path: string, store = false): Promise<void> => {
    const s = await stat(path).catch(() => null)
    if (s?.isFile()) zip.addFile(path, name, { compress: !store })
    else if (s?.isDirectory()) for (const f of await readdir(path)) if (f !== 'session.lock') await add(`${name}/${f}`, join(path, f))
  }
  for (const e of entries) 'data' in e ? zip.addBuffer(e.data, e.name) : await add(e.name, e.path, e.store)
  const tmp = `${out}.part`
  let bytes = 0
  try {
    const failed = new Promise<never>((_, ko) => zip.on('error', ko))
    zip.end()
    await Promise.race([pipeline(zip.outputStream as NodeJS.ReadableStream, new Transform({ transform(c, _e, next) { progress?.(bytes += c.length); next(null, c) } }), createWriteStream(tmp), { signal: stopSignal() }), failed])
    await rename(tmp, out)
  } catch (e) { await rm(tmp, { force: true }); checkStop(); throw e }
}
