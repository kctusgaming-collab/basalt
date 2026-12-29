import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { exists } from './net'

/** Une partie lue dans les journaux que Minecraft laisse dans le dossier de l'instance. */
export interface Run { key: string; seconds: number; end: number; lines: string[]; current: boolean }

const clock = (l: string) => { const m = /^\[(?:\d{1,2}\S{3,5}\d{4} )?(\d\d):(\d\d):(\d\d)/.exec(l); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null }

/** Lit un journal. Sa durée va de sa première à sa dernière ligne datée. */
export function readRun(text: string, end: number, current: boolean): Run | null {
  const lines = text.split(/\r?\n/).filter(l => l.trim())
  const first = lines.findIndex(l => clock(l) !== null), last = lines.findLast(l => clock(l) !== null)
  if (first < 0 || !last) return null
  // Le nom du fichier change quand Minecraft l'archive : son début, lui, ne change pas.
  const key = createHash('sha1').update(lines.slice(first, first + 3).join('\n')).digest('hex').slice(0, 16)
  return { key, seconds: (clock(last)! - clock(lines[first])! + 86400) % 86400, end, lines, current }
}

/** Parties écrites depuis `since`, de la plus ancienne à la plus récente. */
export async function officialRuns(gameDir: string, since: number): Promise<Run[]> {
  const dir = join(gameDir, 'logs'), out: Run[] = []
  for (const f of await readdir(dir).catch(() => [])) {
    if (f !== 'latest.log' && !/^\d{4}-\d\d-\d\d-\d+\.log\.gz$/.test(f)) continue
    const path = join(dir, f), s = await stat(path).catch(() => null)
    if (!s || s.mtimeMs < since || s.size > 64 * 1024 ** 2) continue
    try {
      const raw = await readFile(path), run = readRun((f.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8'), s.mtimeMs, f === 'latest.log')
      if (run) out.push(run)
    } catch { /* en cours d'écriture : on le relira plus tard */ }
  }
  return out.sort((a, b) => a.end - b.end)
}

/** Dernier rapport de plantage écrit depuis `since`. */
export async function crashReport(gameDir: string, since: number): Promise<{ file: string; at: number; lines: string[] } | null> {
  const dir = join(gameDir, 'crash-reports')
  let best: { file: string; at: number } | null = null
  for (const file of await readdir(dir).catch(() => [])) {
    const s = file.endsWith('.txt') ? await exists(join(dir, file)) : null
    if (s && s.mtimeMs > since && s.mtimeMs > (best?.at ?? 0)) best = { file, at: s.mtimeMs }
  }
  return best && { ...best, lines: (await readFile(join(dir, best.file), 'utf8')).split(/\r?\n/) }
}

/** Erreurs qui empêchent toujours le jeu de s'ouvrir, sans rapport de plantage. */
export const refused = (lines: string[]) => lines.some(l => /Incompatible mods found|Some of your mods are incompatible|Missing or unsupported mandatory dependencies/.test(l))
