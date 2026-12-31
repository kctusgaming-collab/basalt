import type { Dirent } from 'node:fs'
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Storage } from '../shared/types'
import type { Instances } from './instances'
import type { LoaderProfile } from './loaders'
import { mavenPath, type VersionJson } from './mojang'
import { lock } from './net'

/** Taille des fichiers d'un dossier, sans suivre les liens. */
async function files(dir: string, rel = ''): Promise<{ rel: string; size: number }[]> {
  const out: { rel: string; size: number }[] = []
  for (const e of await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [] as Dirent[])) {
    const p = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...await files(dir, p))
    else out.push({ rel: p, size: e.isFile() ? (await stat(join(dir, p)).catch(() => null))?.size ?? 0 : 0 })
  }
  return out
}
const sum = (l: { size: number }[]) => l.reduce((s, f) => s + f.size, 0)
export const folderSize = async (dir: string): Promise<number> => sum(await files(dir))
const json = <T>(p: string): Promise<T | null> => readFile(p, 'utf8').then(s => JSON.parse(s) as T, () => null)

/** Fichiers du jeu, de Java et des loaders dont aucune instance n'a plus besoin. Tous peuvent être retéléchargés. */
async function unused(root: string, instances: Instances): Promise<{ rel: string; size: number }[]> {
  const keep = new Set<string>(), folders: string[] = []
  const versions = await readdir(join(root, 'meta', 'versions')).catch(() => []), loaders = await readdir(join(root, 'meta', 'loaders')).catch(() => [])
  const indexes = new Set<string>(), profiles = new Set<string>()
  for (const i of [...await instances.list(), ...await instances.hosts()]) {
    folders.push(`versions/${i.mcVersion}/`, `natives/${i.mcVersion}/`)
    for (const f of versions.filter(f => f.replace(/-[0-9a-f]{8}\.json$/, '') === i.mcVersion)) {
      const v = await json<VersionJson>(join(root, 'meta', 'versions', f))
      if (!v) continue
      indexes.add(v.assetIndex.id)
      folders.push(`java/${v.javaVersion?.component ?? 'jre-legacy'}-`)
      for (const l of v.libraries) {
        keep.add(`libraries/${l.downloads?.artifact?.path ?? mavenPath(l.name)}`)
        for (const c of Object.values(l.downloads?.classifiers ?? {})) keep.add(`libraries/${c.path}`)
      }
    }
    // Sans version choisie, on garde toutes celles qui conviennent.
    const prefix = `${i.loader}-${i.mcVersion}-`
    if (i.loader !== 'vanilla') for (const f of loaders) if (i.loaderVersion ? f === `${prefix}${i.loaderVersion}.json` : f.startsWith(prefix)) profiles.add(f)
  }
  for (const f of profiles) {
    const p = await json<LoaderProfile & { profile?: LoaderProfile; files?: string[]; tools?: string[] }>(join(root, 'meta', 'loaders', f))
    for (const l of (p?.profile ?? p)?.libraries ?? []) keep.add(`libraries/${l.downloads?.artifact?.path ?? mavenPath(l.name)}`)
    for (const x of [...p?.files ?? [], ...p?.tools ?? []]) keep.add(`libraries/${x}`)
  }
  for (const id of indexes) {
    keep.add(`assets/indexes/${id}.json`)
    folders.push(`assets/virtual/${id}/`)
    const index = await json<{ objects: Record<string, { hash: string }> }>(join(root, 'assets', 'indexes', `${id}.json`))
    for (const o of Object.values(index?.objects ?? {})) keep.add(`assets/objects/${o.hash.slice(0, 2)}/${o.hash}`)
  }
  const out: { rel: string; size: number }[] = []
  for (const top of ['versions', 'natives', 'libraries', 'java', 'assets/objects', 'assets/indexes', 'assets/virtual', 'tmp']) {
    for (const f of await files(join(root, top))) { const rel = `${top}/${f.rel}`; if (!keep.has(rel) && !folders.some(d => rel.startsWith(d))) out.push({ rel, size: f.size }) }
  }
  // Sans ces fiches, Forge serait cru installé alors que ses fichiers sont partis.
  for (const f of loaders) if (/^(forge|neoforge)-.+-.+\.json$/.test(f) && !profiles.has(f) && f !== 'forge-promos.json') out.push({ rel: `meta/loaders/${f}`, size: 0 })
  return out
}

export async function storage(root: string, instances: Instances): Promise<Storage> {
  const all = [...await instances.list(), ...await instances.hosts()]
  const each = await Promise.all(all.map(async i => ({ id: i.id, name: i.name, size: sum(await files(instances.path(i.id))) })))
  const shared = await Promise.all(['versions', 'natives', 'libraries', 'java', 'assets', 'meta', 'tmp'].map(d => files(join(root, d)).then(sum)))
  return { instances: each.sort((a, b) => b.size - a.size), shared: shared.reduce((a, b) => a + b, 0), unused: sum(await unused(root, instances)) }
}

/** Efface les fichiers inutiles. Renvoie la place gagnée. À n'appeler que si rien ne tourne ni ne se télécharge. */
export const clean = (root: string, instances: Instances): Promise<number> => lock(`loader:${root}`, () => lock(`game:${root}`, async () => {
  const list = await unused(root, instances)
  for (const f of list) await rm(join(root, f.rel), { force: true })
  // Les dossiers devenus vides partent aussi.
  const prune = async (dir: string): Promise<boolean> => {
    let empty = true
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[])) if (!e.isDirectory() || !await prune(join(dir, e.name))) empty = false
    if (empty) await rm(dir, { recursive: true, force: true })
    return empty
  }
  for (const d of ['versions', 'natives', 'libraries', 'java', 'assets', 'tmp']) await prune(join(root, d))
  return sum(list)
}))
