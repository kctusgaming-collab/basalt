import { execFile, spawn } from 'node:child_process'
import { access, constants, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import { promises as disk } from 'original-fs'
import { download, type AppUpdate, type Progress } from '../core'

const run = promisify(execFile)
const dir = () => join(app.getPath('userData'), 'maj')
/** Le module de fichiers d'Electron prend app.asar pour un dossier et ne sait pas effacer une application : il faut l'original. */
const clear = () => disk.rm(dir(), { recursive: true, force: true, maxRetries: 3 })

/** Attend la fermeture de Basalt, échange les deux applications, puis rouvre. En cas d'échec, l'ancienne revient. */
const SWAP = `i=0
while kill -0 "$1" 2>/dev/null; do i=$((i+1)); [ $i -gt 300 ] && exit 1; sleep 0.2; done
if mv "$2" "$4" 2>"$5"; then
  if mv "$3" "$2" 2>>"$5"; then rm -f "$5"; else rm -rf "$2"; mv "$4" "$2"; fi
fi
open "$2"
`

/** Efface les restes de la mise à jour précédente. Renvoie vrai si elle avait échoué. */
export async function finishUpdate(): Promise<boolean> {
  const failed = await readFile(join(dir(), 'erreur')).then(() => true, () => false)
  await clear().catch(() => {})
  return failed
}

/** Télécharge et vérifie la nouvelle version. La fonction renvoyée l'installe, juste avant de quitter. */
export async function prepareUpdate(u: AppUpdate, step: (label: string) => Progress): Promise<() => void> {
  await clear()
  await mkdir(dir(), { recursive: true })
  const fetch = async (name: string) => {
    const path = join(dir(), name), progress = step('Téléchargement')
    await download({ url: u.url, path, sha256: u.sha256, size: u.size, onBytes: n => progress(Math.round(n / 1048576), Math.round(u.size / 1048576)) })
    return path
  }

  if (process.platform === 'win32') {
    const setup = await fetch('Basalt-installation.exe')
    return () => { spawn(setup, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref() }
  }

  const current = resolve(process.execPath, '../../..')
  if (!current.endsWith('.app') || current.startsWith('/Volumes/') || current.includes('/AppTranslocation/')) {
    throw new Error("Glisse d'abord Basalt dans Applications, puis rouvre-le de là")
  }
  try { await access(dirname(current), constants.W_OK); await access(current, constants.W_OK) }
  catch { throw new Error("Ton compte Mac n'a pas le droit de modifier Basalt. Télécharge la nouvelle version à la main.") }
  const zip = await fetch('Basalt.zip')
  step('Vérification')(0, 0)
  const out = join(dir(), 'nouveau'), next = join(out, 'Basalt.app')
  await run('/usr/bin/ditto', ['-x', '-k', zip, out])
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next])
  const plist = async (key: string) => (await run('/usr/bin/plutil', ['-extract', key, 'raw', join(next, 'Contents', 'Info.plist')])).stdout.trim()
  if (await plist('CFBundleIdentifier') !== 'app.basalt.launcher' || await plist('CFBundleShortVersionString') !== u.version) throw new Error('La mise à jour reçue ne correspond pas à Basalt')
  const script = join(dir(), 'echange.sh')
  await writeFile(script, SWAP)
  return () => { spawn('/bin/sh', [script, String(process.pid), current, next, join(dir(), 'ancien.app'), join(dir(), 'erreur')], { detached: true, stdio: 'ignore', cwd: '/' }).unref() }
}
