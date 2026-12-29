import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Diagnosis, Instance } from '../shared/types'
import type { Instances } from './instances'
import { explain, suspects } from './launch'
import { readZip } from './zip'

/** Identifiants déclarés par un mod, et classes qu'il contient. */
export async function readMod(path: string): Promise<{ ids: string[]; classes: Set<string> }> {
  const ids = new Set<string>(), classes = new Set<string>()
  const parse = (fn: (s: string) => void) => (b: Buffer) => { try { fn(b.toString('utf8')) } catch { /* fiche illisible : on se passe de l'identifiant */ } }
  // Certains mods laissent de vrais retours à la ligne dans leur JSON.
  const id = (s: string) => /"id"\s*:\s*"([\w-]+)"/.exec(s)?.[1]
  await readZip(path, n => {
    if (n.endsWith('.class')) classes.add(n.slice(0, -6).replaceAll('/', '.'))
    if (n === 'fabric.mod.json') return parse(s => { let v: string | undefined; try { v = JSON.parse(s).id } catch { v = id(s) } if (v) ids.add(v) })
    if (n === 'quilt.mod.json') return parse(s => { const v = JSON.parse(s).quilt_loader?.id; if (v) ids.add(v) })
    if (n === 'META-INF/mods.toml' || n === 'META-INF/neoforge.mods.toml') return parse(s => {
      // Les dépendances ont aussi un « modId » : seules les sections [[mods]] comptent.
      for (const part of s.split(/^\s*(?=\[\[)/m)) { const m = /^\[\[mods\]\][\s\S]*?^\s*modId\s*=\s*["']([\w-]+)["']/m.exec(part); if (m) ids.add(m[1]) }
    })
    if (n === 'mcmod.info') return parse(s => { for (const m of s.matchAll(/"modid"\s*:\s*"([^"]+)"/g)) ids.add(m[1]) })
    return null
  })
  return { ids: [...ids], classes }
}

/** Explique un plantage, et retrouve les mods installés qui semblent en cause. */
export async function diagnose(instances: Instances, inst: Instance, lines: string[]): Promise<Diagnosis> {
  const base = explain(lines), { ids, classes } = suspects(lines)
  if (!ids.length && !classes.length) return base
  const dir = join(instances.gameDir(inst.id), 'mods'), on = inst.content.filter(c => c.kind === 'mod' && c.enabled), here = new Set(await readdir(dir).catch(() => []))
  const mods = (await Promise.all(on.filter(c => here.has(c.file)).map(async c => ({ c, ...await readMod(join(dir, c.file)).catch(() => ({ ids: [] as string[], classes: new Set<string>() })) }))))
  const same = (a: string, b: string) => a.toLowerCase().replaceAll('-', '_') === b.toLowerCase().replaceAll('-', '_')
  const found = ids.flatMap(id => mods.filter(m => m.ids.some(x => same(x, id))))
  // Sans mod nommé, la première classe de l'erreur qui appartient à un mod le désigne.
  if (!found.length) for (const k of classes) { const m = mods.find(m => m.classes.has(k)); if (m) { found.push(m); break } }
  const list = [...new Set(found)].slice(0, 3).map(({ c }) => ({ file: c.file, title: c.title }))
  if (!list.length) return base
  const vague = base.title === "Le jeu s'est fermé à cause d'une erreur" || base.title.startsWith('Le mod «')
  return { ...base, ...(vague && { title: `« ${list[0].title} » semble en cause`, details: ['Désactive-le pour vérifier. Le journal contient le détail.'] }), mods: list }
}
