import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkStop, stopSignal } from './cancel'
import { HttpError, download, exists, request, type Progress } from './net'

/** Le serveur de mises à jour d'Horizon : son launcher et son installateur s'en servent aussi. */
const HOST = 'https://dl.playhorizon.dev'
/** Clé racine d'Horizon, prise dans son code public (crates/horizon-release-sign/root-keys.txt). Tout le reste en découle. */
const ROOT: Keys = { keys: ['M552DlGPycMhcT7WEZ9xWhkUE+tAUO1KSNOx1sdQ9lU='], threshold: 1 }
const REFUSED = "Cette version d'Horizon n'a pas la bonne signature, alors Basalt ne l'installe pas. Réessaie plus tard."

interface Keys { keys: string[]; threshold: number }
interface Head { format: number; role: string; epoch: number; seq: number }
interface Roles extends Head { root: Keys; releases: string[]; launcher: string[]; floors: { releases: number } }
interface Listed { tag: string; sums: string; files: { name: string; sha256: string; size: number }[] }

const key = (raw: string): KeyObject => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(raw, 'base64')]), format: 'der', type: 'spki' })
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
/** Combien de ces clés, toutes différentes, ont signé ce texte. */
const signers = (text: Buffer, signatures: string[], keys: string[]): number =>
  [...new Set(keys)].filter(k => signatures.slice(0, 16).some(s => { const b = Buffer.from(s, 'base64'); return b.length === 64 && verify(null, text, key(k), b) })).length

/** Ouvre un fichier signé. Rien n'en est lu tant que la signature n'est pas bonne. */
function open<T extends Head>(file: Buffer, kind: 'roles' | 'releases', by: Keys): T {
  const e = JSON.parse(file.toString()) as { payload: string; signatures: string[] }, payload = Buffer.from(e.payload, 'base64')
  if (by.threshold < 1 || signers(Buffer.concat([Buffer.from(`horizon dist v2 ${kind}\n`), payload]), e.signatures, by.keys) < by.threshold) throw new Error(REFUSED)
  const body = JSON.parse(payload.toString()) as T
  if (body.format !== 2 || body.role !== kind) throw new Error(REFUSED)
  return body
}

async function small(url: string, max = 4 << 20): Promise<Buffer> {
  const res = await request(url, { signal: AbortSignal.timeout(60_000), cache: 'no-store' })
  if (!res.ok) throw new HttpError(res.status, url)
  const b = Buffer.from(await res.arrayBuffer())
  if (b.length > max) throw new Error(REFUSED)
  return b
}

const fileName = (): string => {
  const arm = process.arch === 'arm64'
  if (process.platform === 'win32') return `horizon-launcher-setup${arm ? '-arm64' : ''}.exe`
  if (process.platform === 'darwin') return `horizon-launcher-macos-${arm ? 'arm64' : 'x64'}.zip`
  if (arm) throw new Error("Horizon n'existe pas pour cet ordinateur")
  return 'horizon-launcher-linux-x86_64.tar.gz'
}
const numbers = (tag: string) => tag.slice('launcher@'.length).split('.').map(Number)

/** Dernière version du launcher d'Horizon pour cet ordinateur, contrôlée signature après signature depuis la clé racine. */
export async function latestHorizon(root = ROOT): Promise<{ tag: string; url: string; sha256: string; size: number }> {
  let roles: Roles | undefined
  for (let n = 1; n <= 64; n++) {
    const file = await small(`${HOST}/dist/roles-${n}.json`, 64 << 10).catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e })
    if (!file) break
    const next = open<Roles>(file, 'roles', roles?.root ?? root)
    open(file, 'roles', next.root)
    if (next.epoch !== n) throw new Error(REFUSED)
    roles = next
  }
  if (!roles) throw new Error(REFUSED)
  const list = open<Head & { tags: Listed[] }>(await small(`${HOST}/dist/releases.json`), 'releases', { keys: roles.releases, threshold: 1 })
  if (list.epoch !== roles.epoch || list.seq < roles.floors.releases) throw new Error(REFUSED)
  const name = fileName()
  const best = list.tags.filter(t => /^launcher@\d+\.\d+\.\d+$/.test(t.tag) && t.files.some(f => f.name === name))
    .sort((a, b) => { const x = numbers(a.tag), y = numbers(b.tag); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] })[0]
  if (!best) throw new Error("Horizon n'existe pas pour cet ordinateur")
  // Le launcher a sa propre clé, en plus de celle de la liste.
  const at = (f: string) => `${HOST}/${best.tag}/${f}`, sums = await small(at('SHA256SUMS')), file = best.files.find(f => f.name === name)!
  const signed = signers(Buffer.concat([Buffer.from(`horizon release ${best.tag}\n`), sums]), (await small(at('SHA256SUMS.sig'))).toString().split('\n').map(l => l.trim()).filter(Boolean), roles.launcher)
  const line = sums.toString().split('\n').map(l => l.trim().split(/ [ *]/)).find(([, n]) => n === name)
  if (!signed || sha256(sums) !== best.sums || line?.[0] !== file.sha256) throw new Error(REFUSED)
  return { tag: best.tag, url: at(name), sha256: file.sha256, size: file.size }
}

const command = (exe: string, args: string[]) => new Promise<void>((ok, ko) => {
  const p = spawn(exe, args, { stdio: 'ignore', windowsHide: true, signal: stopSignal() })
  p.once('error', ko).once('close', c => c === 0 ? ok() : ko(new Error("Horizon n'a pas pu s'installer")))
})

/** Télécharge et installe Horizon pour ce joueur seulement, sans mot de passe. */
export async function installHorizon(step: (label: string) => Progress, root = ROOT, home = homedir()): Promise<void> {
  step("Vérification d'Horizon")(0, 0)
  const last = await latestHorizon(root), dir = await mkdtemp(join(tmpdir(), 'basalt-horizon-')), file = join(dir, fileName()), mb = (n: number) => Math.round(n / 1048576)
  try {
    const bytes = step("Téléchargement d'Horizon (Mo)")
    await download({ url: last.url, path: file, sha256: last.sha256, onBytes: n => bytes(mb(n), mb(last.size)) })
    step("Installation d'Horizon")(0, 0)
    checkStop()
    if (process.platform === 'win32') return await command(file, ['setup', '--quiet'])
    const out = join(dir, 'contenu')
    await mkdir(out)
    if (process.platform === 'darwin') {
      await command('/usr/bin/ditto', ['-x', '-k', file, out])
      await command('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(out, 'Horizon.app')])
      await place(join(out, 'Horizon.app'), join(home, 'Applications'), 'Horizon.app')
    } else {
      await command('tar', ['-xzf', file, '-C', out, 'horizon-launcher'])
      await chmod(join(out, 'horizon-launcher'), 0o755)
      await place(join(out, 'horizon-launcher'), join(home, '.local', 'bin'), 'horizon-launcher')
    }
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}) }
}

/** Range à sa place ce qui vient d'être vérifié, sans jamais remplacer ce qui s'y trouve. */
async function place(from: string, folder: string, name: string): Promise<void> {
  const to = join(folder, name)
  await mkdir(folder, { recursive: true })
  if (await exists(to)) throw new Error(`Il y a déjà un élément « ${name} » dans ${folder}`)
  try { await rename(from, to) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    // Dossier temporaire sur un autre disque : copie à côté, puis mise en place d'un coup.
    const part = join(folder, `.${name}.part`)
    await rm(part, { recursive: true, force: true })
    await command('/bin/cp', ['-R', from, part])
    await rename(part, to)
  }
}
