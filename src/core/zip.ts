import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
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

/** Pour chaque entrée, `pick` renvoie un chemin de destination, un tampon à remplir, ou null. */
export function readZip(file: string, pick: (name: string) => string | ((b: Buffer) => void) | null): Promise<void> {
  return new Promise((ok, ko) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return ko(new Error('Archive illisible', { cause: err }))
      const fail = (e: unknown) => { zip.close(); ko(e) }
      zip.on('error', fail)
      zip.on('end', () => ok())
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          const target = entry.fileName.endsWith('/') ? null : pick(entry.fileName)
          if (!target) return zip.readEntry()
          zip.openReadStream(entry, async (e, stream) => {
            if (e || !stream) return fail(e)
            try {
              if (typeof target === 'string') {
                await mkdir(dirname(target), { recursive: true })
                await pipeline(stream, createWriteStream(target))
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
export type ZipEntry = { name: string; data: Buffer } | { name: string; path: string }

export async function writeZip(out: string, entries: ZipEntry[]): Promise<void> {
  await mkdir(dirname(out), { recursive: true })
  const zip = new yazl.ZipFile()
  const add = async (name: string, path: string): Promise<void> => {
    const s = await stat(path).catch(() => null)
    if (s?.isFile()) zip.addFile(path, name)
    else if (s?.isDirectory()) for (const f of await readdir(path)) if (f !== 'session.lock') await add(`${name}/${f}`, join(path, f))
  }
  for (const e of entries) 'data' in e ? zip.addBuffer(e.data, e.name) : await add(e.name, e.path)
  const tmp = `${out}.part`
  try {
    const failed = new Promise<never>((_, ko) => zip.on('error', ko))
    zip.end()
    await Promise.race([pipeline(zip.outputStream as NodeJS.ReadableStream, createWriteStream(tmp)), failed])
    await rename(tmp, out)
  } catch (e) { await rm(tmp, { force: true }); throw e }
}
