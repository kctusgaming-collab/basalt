import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { exists } from '../core'

/** Ouvre le launcher officiel. L'instance y est déjà prête, même si l'ouverture échoue. */
export async function openOfficial(): Promise<void> {
  const failed = new Error("L'instance est prête. Ouvre toi-même le launcher officiel de Minecraft pour y jouer.")
  if (process.platform === 'darwin') {
    await promisify(execFile)('/usr/bin/open', ['-a', 'Minecraft']).catch(() => { throw failed })
  } else if (process.platform === 'win32') {
    const old = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Minecraft Launcher', 'MinecraftLauncher.exe')
    const [exe, ...args] = await exists(old) ? [old] : ['explorer.exe', 'shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft']
    await new Promise<void>((ok, ko) => {
      const p = spawn(exe, args, { detached: true, stdio: 'ignore' })
      p.once('spawn', () => { p.unref(); ok() }).once('error', () => ko(failed))
    })
  } else throw failed
}
