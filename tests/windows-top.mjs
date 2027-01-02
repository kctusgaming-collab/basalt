// Photo du haut de la fenêtre avec les vrais boutons du système : une capture de page ne les montre pas.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { _electron } from 'playwright-core'

const out = process.argv[2] ?? 'haut'
await mkdir(out, { recursive: true })
for (const [look, icons, name = look] of [['panorama'], ['atelier', false], ['atelier', true, 'atelier-logos'], ['orgues']]) {
  const home = await mkdtemp(join(tmpdir(), 'haut-'))
  for (const n of [0, 1, 2]) {
    await mkdir(join(home, 'data', 'instances', `i${n}`), { recursive: true })
    await writeFile(join(home, 'data', 'instances', `i${n}`, 'instance.json'), JSON.stringify({ id: `i${n}`, name: `Monde ${n + 1}`, mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048, jvmArgs: '', created: 1, playSeconds: 60, content: [] }))
  }
  await writeFile(join(home, 'data', 'settings.json'), JSON.stringify({ language: 'fr', look, icons, theme: 'light', seen: '99.0.0', guided: true, animations: false }))
  const app = await _electron.launch({ colorScheme: null, executablePath: electron, args: ['.'], env: { ...process.env, BASALT_DATA: home } })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await page.waitForTimeout(2500)
  const shot = await app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.show(); win.focus()
    const area = screen.getPrimaryDisplay()
    win.setBounds({ x: 0, y: 0, width: Math.min(1240, area.size.width), height: Math.min(700, area.size.height) })
    await new Promise(r => setTimeout(r, 1500))
    const source = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: area.size }))[0]
    if (!source || source.thumbnail.isEmpty()) return null
    const size = win.getBounds()
    return { size, jpg: source.thumbnail.crop({ x: 0, y: 0, width: size.width, height: 150 }).toJPEG(70).toString('base64') }
  })
  if (!shot) throw new Error(`${look} : fenêtre introuvable`)
  await writeFile(join(out, `${name}.jpg`), Buffer.from(shot.jpg, 'base64'))
  // L'image passe aussi par le journal, lisible sans rien télécharger.
  console.log(`IMAGE ${name} ${shot.size.width}x${shot.size.height} ${shot.jpg}`)
  await app.evaluate(({ app }) => app.exit()).catch(() => {})
}
process.exit()
