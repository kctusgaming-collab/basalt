import { checkStop } from './cancel'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { delimiter } from 'node:path'
import { version } from '../../package.json'
import type { Diagnosis, Instance } from '../shared/types'
import { latestLoader, loaderProfile, type LoaderProfile } from './loaders'
import { allowed, type Arg, type GameFiles, type Mojang, compareVersions } from './mojang'
import type { Progress } from './net'

export interface Session { name: string; uuid: string; token: string; xuid?: string }

/** Découpe les arguments saisis à la main, en respectant les guillemets. */
export const splitArgs = (s: string): string[] =>
  [...s.matchAll(/(?:[^\s"]+|"[^"]*")+/g)].map(m => m[0].replaceAll('"', ''))

/** Sépare « adresse:port ». Renvoie null si ce n'est pas une adresse de serveur. */
export function parseServer(s: string): { host: string; port: string } | null {
  const m = /^([\p{L}\p{N}_][\p{L}\p{N}_.-]*)(?::(\d{1,5}))?$/u.exec(s.trim())
  return m && Number(m[2] ?? 1) >= 1 && Number(m[2] ?? 1) <= 65535 ? { host: m[1], port: m[2] ?? '25565' } : null
}

export function buildArgs(inst: Instance, g: GameFiles, loader: LoaderProfile | null, gameDir: string, session: Session | null, world?: string): string[] {
  // La démo n'a pas accès au multijoueur, et un monde choisi passe avant le serveur.
  const server = session && !world && inst.server ? parseServer(inst.server) : null
  const quickServer = !!server && JSON.stringify(g.json.arguments?.game ?? []).includes('is_quick_play_multiplayer')
  const vars: Record<string, string> = {
    auth_player_name: session?.name ?? 'Demo',
    auth_uuid: session?.uuid ?? '0'.repeat(32),
    auth_access_token: session?.token ?? '0',
    auth_session: session ? `token:${session.token}:${session.uuid}` : '-',
    auth_xuid: session?.xuid ?? '', clientid: '', user_type: 'msa', user_properties: '{}',
    version_name: g.json.id, version_type: 'Basalt',
    game_directory: gameDir, assets_root: g.assetsRoot, game_assets: g.gameAssets, assets_index_name: g.json.assetIndex.id,
    natives_directory: g.natives, launcher_name: 'Basalt', launcher_version: version,
    resolution_width: String(inst.width ?? 854), resolution_height: String(inst.height ?? 480), quickPlaySingleplayer: world ?? '', quickPlayMultiplayer: server ? `${server.host}:${server.port}` : '',
    classpath: g.classpath.join(delimiter), classpath_separator: delimiter, library_directory: g.libraries,
  }
  const fill = (s: string) => s.replace(/\$\{(\w+)\}/g, (m, k) => vars[k] ?? m)
  const features = { is_demo_user: !session, has_custom_resolution: !!(inst.width && inst.height), is_quick_play_singleplayer: !!world, is_quick_play_multiplayer: quickServer }
  const expand = (args: Arg[]) => args.flatMap(a =>
    typeof a === 'string' ? [a] : allowed(a.rules, features) ? [a.value].flat() : []).map(fill)

  const legacy = loader?.minecraftArguments ?? g.json.minecraftArguments
  const jvm = expand(g.json.arguments?.jvm ?? ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'])
  const size = features.has_custom_resolution ? ['--width', vars.resolution_width, '--height', vars.resolution_height] : []
  const flags = inst.fullscreen ? ['--fullscreen'] : []
  // Avant la 1.20, le serveur se donne en deux options.
  const join = server && !quickServer ? ['--server', server.host, '--port', server.port] : []
  // Ces options passent en premier : l'ancien Forge oublie une option sans valeur placée à la fin.
  const game = legacy ? [...(session ? [] : ['--demo']), ...flags, ...size, ...join, ...legacy.split(' ').map(fill)] : [...flags, ...join, ...expand(g.json.arguments!.game)]
  return [
    `-Xmx${inst.memoryMb}M`, `-Xms${Math.min(512, inst.memoryMb)}M`,
    ...(g.logConfig ? [g.json.logging!.client!.argument.replace('${path}', g.logConfig)] : []),
    ...splitArgs(inst.jvmArgs),
    ...expand(loader?.arguments?.jvm ?? []), ...jvm,
    loader?.mainClass ?? g.json.mainClass,
    ...game, ...expand(loader?.arguments?.game ?? []),
  ]
}

const OWN = /^(minecraft|java|forge|neoforge|fml\w*|fabricloader|fabric-loader|quilt_loader|mixinextras|mixin)$/
/** Identifiants des mods que le journal accuse, du plus sûr au moins sûr, et classes vues dans l'erreur. */
export function suspects(lines: string[]): { ids: string[]; classes: string[] } {
  const text = lines.join('\n'), ids: string[] = []
  if (/OutOfMemoryError|Could not reserve enough space|Unrecognized (VM )?option|Could not create the Java Virtual Machine/.test(text)) return { ids, classes: [] }
  const add = (re: RegExp) => { for (const m of text.matchAll(re)) if (!OWN.test(m[1])) ids.push(m[1]) }
  // Fabric : le mod qui réclame ce qui manque.
  add(/Mod '[^'\n]*' \(([\w-]+)\) [^\n]*? (?:requires|is incompatible with|breaks) /g)
  add(/provided by '([\w-]+)'/g)
  // Forge et NeoForge
  add(/Requested by: '([\w-]+)'/g)
  add(/\(([\w-]+)\) (?:has failed to load correctly|encountered an error)/g)
  add(/Suspected Mods?: [^\n(]*\(([\w-]+)\)/g)
  add(/Mixin (?:apply|transformation|prepare)[^\n]*(?:for|from) mod ([\w-]+)/gi)
  add(/from mod ([\w-]+)/g)
  // Dans l'erreur elle-même : seulement la dernière, celle qui a fermé le jeu.
  const at = lines.findLastIndex(l => /---- Minecraft Crash Report ----|Exception in thread "|#@!@# Game crashed/.test(l))
  const classes: string[] = []
  if (at >= 0) {
    const trace = lines.slice(Math.max(0, at - 5), at + 400)
    for (const l of trace) {
      if (/^-- (System Details|Head) --/.test(l) && classes.length) break
      if (!/^\s*at /.test(l)) continue
      const merged = /\$\w{6}\$([a-z][\w-]*?)\$/.exec(l)?.[1], module = /TRANSFORMER\/([\w-]+)@/.exec(l)?.[1]
      for (const id of [merged, module]) if (id && !OWN.test(id)) ids.push(id)
      const cls = /^\s*at (?:[^\s(]*\/)?((?:[a-z_][\w]*\.)+[A-Z][\w]*)/.exec(l)?.[1]
      if (cls && !/^(java|jdk|sun|javax|net\.minecraft|com\.mojang|net\.fabricmc|net\.neoforged|net\.minecraftforge|cpw|org\.(lwjgl|spongepowered|quiltmc|apache|slf4j))\./.test(cls)) classes.push(cls)
    }
  }
  return { ids: [...new Set(ids)], classes: [...new Set(classes)] }
}

/** Explique un plantage à partir du journal, quand la cause est reconnaissable. */
export function explain(lines: string[]): Diagnosis {
  const text = lines.join('\n')
  if (/Incompatible mods found|Some of your mods are incompatible/.test(text)) {
    const details = lines.filter(l => /^\s*- (Mod|Install|Replace|Remove) /.test(l)).map(l => l.trim().slice(2))
    return { title: 'Des mods ne sont pas compatibles entre eux', details: [...new Set(details)].slice(0, 6) }
  }
  // Forge et NeoForge
  if (/Missing or unsupported mandatory dependencies/.test(text)) {
    const details = [...text.matchAll(/Mod ID: '([^']+)', Requested by: '([^']+)', Expected range: '([^']+)', Actual version: '([^']+)'/g)]
      .map(m => `« ${m[2]} » a besoin de « ${m[1]} » ${m[3]}${m[4] === '[MISSING]' ? ', qui manque' : ` (installé : ${m[4]})`}`)
    return { title: 'Il manque des mods, ou leur version ne convient pas', details: [...new Set(details)].slice(0, 6) }
  }
  if (/OutOfMemoryError|Could not reserve enough space/.test(text)) {
    return { title: 'Minecraft a manqué de mémoire', details: ["Change la mémoire allouée dans les réglages de l'instance."] }
  }
  if (/Unrecognized (VM )?option|Could not create the Java Virtual Machine/.test(text)) {
    return { title: 'Un argument Java est invalide', details: ["Vide le champ « Arguments Java » dans les réglages de l'instance."] }
  }
  const mixin = /from mod ([\w-]+)/.exec(lines.find(l => /Mixin.*(failed|error)/i.test(l)) ?? '')?.[1]
  if (mixin) return { vague: true, title: `Le mod « ${mixin} » semble en cause`, details: ['Désactive-le ou mets-le à jour, puis relance.'] }
  return { vague: true, title: "Le jeu s'est fermé à cause d'une erreur", details: ['Le journal contient le détail.'] }
}

/** Transforme la sortie XML de log4j en lignes lisibles. */
export function logParser(emit: (lines: string[]) => void): (chunk: string) => void {
  let buffer = '', event: string[] | null = null
  const finish = (xml: string): string[] => {
    const attr = (n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(xml)?.[1] ?? ''
    const cdata = (tag: string) => {
      const m = new RegExp(`<log4j:${tag}>([\\s\\S]*?)</log4j:${tag}>`).exec(xml)?.[1] ?? ''
      return m.trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trimEnd()
    }
    const t = Number(attr('timestamp'))
    const time = t ? new Date(t).toTimeString().slice(0, 8) : ''
    return [`[${time}] [${attr('level')}] ${cdata('Message')}`, cdata('Throwable')].filter(Boolean).join('\n').split('\n')
  }
  return chunk => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop()!
    const out: string[] = []
    for (const l of lines) {
      if (!event && /^\s*<log4j:Event\b/.test(l)) event = []
      if (!event) { if (l.trim()) out.push(l); continue }
      event.push(l)
      if (l.includes('</log4j:Event>')) { out.push(...finish(event.join('\n'))); event = null }
    }
    if (out.length) emit(out)
  }
}

export async function launch(o: {
  inst: Instance; root: string; gameDir: string; mojang: Mojang; session: Session | null; world?: string
  step: (label: string) => Progress; onLog: (lines: string[]) => void; onLoader: (v: string) => Promise<unknown>
}): Promise<ChildProcess> {
  await mkdir(o.gameDir, { recursive: true })
  if (!o.session && o.inst.loader === 'forge' && compareVersions(o.inst.mcVersion, '1.13') < 0) {
    throw new Error(`Forge refuse la démo en ${o.inst.mcVersion}. Connecte ton compte Microsoft pour jouer à cette version.`)
  }
  let loader: LoaderProfile | null = null
  if (o.inst.loader !== 'vanilla') {
    let v = o.inst.loaderVersion
    if (!v) { v = await latestLoader(o.root, o.inst.loader, o.inst.mcVersion); await o.onLoader(v) }
    loader = await loaderProfile(o.root, o.mojang, o.inst.loader, o.inst.mcVersion, v, o.step)
  }
  const files = await o.mojang.install(o.inst.mcVersion, loader?.libraries ?? [], o.gameDir, o.step)
  checkStop()
  const child = spawn(files.java, buildArgs(o.inst, files, loader, o.gameDir, o.session, o.world), { cwd: o.gameDir, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const s of [child.stdout!, child.stderr!]) { s.setEncoding('utf8'); s.on('data', logParser(o.onLog)) }
  await new Promise<void>((ok, ko) => {
    child.once('spawn', ok)
    child.once('error', e => ko(new Error("Java n'a pas pu démarrer", { cause: e })))
  })
  return child
}
