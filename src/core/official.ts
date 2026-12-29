import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Instance } from '../shared/types'
import { latestLoader, loaderInstall } from './loaders'
import type { Mojang } from './mojang'
import { exists, writeJson, type Progress } from './net'
import { safeJoin } from './zip'

/** Dossier du launcher officiel de Minecraft. */
export function officialDir(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'minecraft')
  return platform === 'win32' ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), '.minecraft') : join(homedir(), '.minecraft')
}

/** La version du Microsoft Store garde ses profils dans un second fichier. */
const PROFILES = ['launcher_profiles.json', 'launcher_profiles_microsoft_store.json']

/**
 * Ajoute l'instance au launcher officiel, comme le font les installateurs de Fabric et de Forge.
 * Le joueur y est déjà connecté : Basalt ne voit jamais son compte. Renvoie la version du loader.
 */
export async function addToOfficial(o: {
  inst: Instance; root: string; gameDir: string; mojang: Mojang; dir?: string; step: (label: string) => Progress
}): Promise<string | undefined> {
  const { inst } = o, dir = o.dir ?? officialDir()
  const lists = (await Promise.all(PROFILES.map(async f => await exists(join(dir, f)) ? join(dir, f) : null))).filter(f => f !== null)
  if (!lists.length) throw new Error("Installe le launcher officiel de Minecraft, ouvre-le une fois et connecte-toi, puis réessaie")
  // On lit tout avant d'écrire : un fichier illisible n'est jamais remplacé.
  const read = await Promise.all(lists.map(async path => {
    try {
      const data = JSON.parse(await readFile(path, 'utf8')) as { profiles?: Record<string, object> }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
      return { path, data }
    } catch { throw new Error('Les profils du launcher officiel sont illisibles. Ouvre-le une fois, ferme-le, puis réessaie.') }
  }))

  let id = inst.mcVersion, version = inst.loaderVersion
  if (inst.loader !== 'vanilla') {
    version ??= await latestLoader(o.root, inst.loader, inst.mcVersion)
    const { profile, files } = await loaderInstall(o.root, o.mojang, inst.loader, inst.mcVersion, version, o.step)
    // Les fichiers déposés par l'installation de Forge ne sont pas dans la liste du launcher officiel : on les copie.
    const copying = o.step('Préparation du launcher officiel')
    for (const [i, f] of files.entries()) {
      copying(i, files.length)
      const from = safeJoin(join(o.root, 'libraries'), f), to = safeJoin(join(dir, 'libraries'), f)
      const [a, b] = await Promise.all([exists(from), exists(to)])
      if (a && a.isFile() && a.size !== b?.size) { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to) }
    }
    id = `basalt-${inst.loader}-${inst.mcVersion}-${version}`
    const now = new Date().toISOString()
    await writeJson(join(dir, 'versions', id, `${id}.json`), {
      id, inheritsFrom: inst.mcVersion, type: 'release', time: now, releaseTime: now,
      mainClass: profile.mainClass, libraries: profile.libraries, arguments: profile.arguments, minecraftArguments: profile.minecraftArguments,
    })
  }

  const key = `basalt-${inst.id}`, now = new Date().toISOString()
  for (const { path, data } of read) {
    await copyFile(path, `${path}.basalt`)
    await writeJson(path, { ...data, profiles: { ...data.profiles, [key]: {
      ...data.profiles?.[key], name: `${inst.name} (Basalt)`, type: 'custom', icon: 'Furnace', created: new Date(inst.created).toISOString(), lastUsed: now,
      lastVersionId: id, gameDir: o.gameDir, javaArgs: `-Xmx${inst.memoryMb}M ${inst.jvmArgs}`.trim(),
      resolution: inst.width && inst.height ? { width: inst.width, height: inst.height } : undefined,
    } } })
  }
  return version
}
