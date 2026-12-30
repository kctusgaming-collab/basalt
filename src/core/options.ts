import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Instances } from './instances'
import { exists, writeJson } from './net'

/** Réglages du joueur, les mêmes partout. L'affichage et les packs restent propres à chaque instance. */
const MINE = /^(key_.+|soundCategory_.+|mouseSensitivity|mouseWheelSensitivity|lang|invertYMouse|autoJump|toggleCrouch|toggleSprint|fov|guiScale)$/
/** Les touches s'écrivent en numéros avant Minecraft 1.13, puis en noms. */
interface Common { old: Record<string, string>; keys: Record<string, string>; rest: Record<string, string> }

const lines = (text: string) => text.split(/\r?\n/)
const split = (l: string): [string, string] => { const i = l.indexOf(':'); return i < 0 ? [l, ''] : [l.slice(0, i), l.slice(i + 1)] }
const family = (key: string) => /^-?\d+$/.test(key) ? 'old' : 'keys'

/** Retient les réglages du joueur lus dans options.txt. */
export function takeOptions(common: Common | null, text: string): Common {
  const next: Common = { old: { ...common?.old }, keys: { ...common?.keys }, rest: { ...common?.rest } }
  for (const [k, v] of lines(text).map(split)) {
    if (!MINE.test(k) || !v) continue
    // Forge ajoute Ctrl ou Maj à la touche, ce que le jeu normal ne sait pas lire.
    if (k.startsWith('key_')) { if (!/:(CONTROL|SHIFT|ALT)$/.test(v)) next[family(v)][k] = v } else next.rest[k] = v
  }
  return next
}

/** Écrit ces réglages dans options.txt, sans rien ajouter que cette version ne connaisse déjà. */
export function giveOptions(common: Common, text: string): string {
  return lines(text).map(l => {
    const [k, now] = split(l)
    if (!MINE.test(k)) return l
    const v = (k.startsWith('key_') ? common[family(now)] : common.rest)[k]
    if (v === undefined) return l
    // Avant 1.11, « fr_FR » ; ensuite « fr_fr ».
    return `${k}:${k === 'lang' && /_[A-Z]+$/.test(now) ? v.replace(/_.+$/, s => s.toUpperCase()) : k === 'lang' && /_[a-z]+$/.test(now) ? v.toLowerCase() : v}`
  }).join('\n')
}

export class Options {
  constructor(private root: string, private instances: Instances) {}
  private file = () => join(this.root, 'options.json')
  private read = () => readFile(this.file(), 'utf8').then(s => JSON.parse(s) as Common, () => null)
  private path = (id: string) => join(this.instances.gameDir(id), 'options.txt')

  /** Après une partie : les derniers réglages du joueur deviennent ceux de toutes ses instances. */
  async remember(id: string): Promise<void> {
    const inst = await this.instances.get(id), text = await readFile(this.path(id), 'utf8').catch(() => null)
    if (inst.ownOptions || text === null) return
    await writeJson(this.file(), takeOptions(await this.read(), text))
  }
  /** Part des réglages de la dernière instance jouée. */
  async start(): Promise<void> {
    for (const i of await this.instances.list()) if (!i.ownOptions && await exists(this.path(i.id))) return this.remember(i.id)
  }
  /** Avant une partie. */
  async give(id: string): Promise<void> {
    const inst = await this.instances.get(id)
    if (inst.ownOptions) return
    if (!await exists(this.path(id))) await this.instances.copyOptions(id)
    const common = await this.read(), text = await readFile(this.path(id), 'utf8').catch(() => null)
    if (!common || text === null) return
    const next = giveOptions(common, text)
    if (next === text) return
    // Les réglages d'avant restent à côté, une seule fois.
    if (!await exists(`${this.path(id)}.avant-basalt`)) await copyFile(this.path(id), `${this.path(id)}.avant-basalt`)
    await writeFile(this.path(id), next)
  }
}
