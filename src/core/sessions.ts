import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PlaySession } from '../shared/types'
import type { Instances } from './instances'
import { lock, writeJson } from './net'
import { officialRuns } from './official-runs'

interface Saved { runs: Record<string, PlaySession>; read: Record<string, number> }

/**
 * Parties jouées, lues dans les journaux que Minecraft laisse dans chaque instance :
 * celles d'avant cette page y sont aussi, et celles du launcher officiel.
 */
export class Sessions {
  constructor(private root: string, private instances: Instances) {}
  private file = () => join(this.root, 'sessions.json')
  private load = (): Promise<Saved> => readFile(this.file(), 'utf8').then(s => { const v = JSON.parse(s) as Saved; if (!v.runs || !v.read) throw new Error(); return v }).catch(() => ({ runs: {}, read: {} }))

  /** Relit les journaux récents, puis renvoie toutes les parties, de la plus ancienne à la plus récente. */
  list(): Promise<PlaySession[]> {
    return lock(`sessions:${this.root}`, async () => {
      const s = await this.load(), before = JSON.stringify(s.runs)
      // La plus ancienne d'abord : une copie d'instance emporte ses journaux, qui restent comptés à l'originale.
      for (const i of (await this.instances.list()).sort((a, b) => a.created - b.created)) {
        const now = Date.now()
        for (const r of await officialRuns(this.instances.gameDir(i.id), (s.read[i.id] ?? 0) - 86_400_000)) {
          // Un journal à peine commencé n'a pas encore son empreinte définitive.
          if (r.lines.length < 3) continue
          const known = s.runs[r.key]
          if (known && known.id !== i.id) continue
          // Le début ne bouge plus une fois connu : Minecraft réécrit la date du fichier en l'archivant.
          s.runs[r.key] = { id: i.id, name: i.name, start: known?.start ?? Math.round(r.end - r.seconds * 1000), seconds: Math.max(known?.seconds ?? 0, r.seconds) }
        }
        for (const r of Object.values(s.runs)) if (r.id === i.id) r.name = i.name
        s.read[i.id] = now
      }
      if (JSON.stringify(s.runs) !== before) await writeJson(this.file(), s)
      return Object.values(s.runs).filter(r => r.seconds >= 30).sort((a, b) => a.start - b.start)
    })
  }
}
