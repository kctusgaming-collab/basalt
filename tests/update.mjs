// Installe l'application construite, lui propose une fausse version 99 et vérifie qu'elle se remplace et redémarre.
// À lancer seulement sur une machine jetable (GitHub Actions) : le test écrit dans Applications.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

if (!process.env.CI) throw new Error('Réservé à GitHub Actions')
const mac = process.platform === 'darwin', tmp = mkdtempSync(join(tmpdir(), 'basalt-maj-'))
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const until = async (what, ok) => {
  for (let i = 0; i < 120; i++) { try { if (ok()) return console.log(`ok : ${what}`) } catch { /* pas encore */ } await new Promise(r => setTimeout(r, 1000)) }
  throw new Error(`Jamais arrivé : ${what}`)
}
let exe, file, name, replaced
if (mac) {
  const plist = app => join(app, 'Contents/Info.plist'), installed = '/Applications/Basalt.app', next = join(tmp, 'Basalt.app')
  run('ditto', 'release/mac-universal/Basalt.app', installed)
  run('ditto', installed, next)
  run('plutil', '-replace', 'CFBundleShortVersionString', '-string', '99.0.0', plist(next))
  run('codesign', '--force', '--sign', '-', next)
  name = 'Basalt-99.0.0-mac-universal.zip'; file = join(tmp, name)
  run('ditto', '-c', '-k', '--keepParent', next, file)
  exe = join(installed, 'Contents/MacOS/Basalt')
  replaced = () => run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', plist(installed)) === '99.0.0'
} else {
  file = resolve('release', readdirSync('release').find(f => f.endsWith('-win-x64.exe'))); name = 'Basalt-99.0.0-win-x64.exe'
  run(file, '/S')
  const programs = join(process.env.LOCALAPPDATA, 'Programs')
  await until('installation', () => readdirSync(programs).some(d => existsSync(join(programs, d, 'Basalt.exe'))))
  const dir = join(programs, readdirSync(programs).find(d => existsSync(join(programs, d, 'Basalt.exe'))))
  exe = join(dir, 'Basalt.exe')
  // Ce fichier sans importance doit revenir avec la mise à jour.
  const witness = join(dir, 'LICENSES.chromium.html')
  await until('fichier témoin', () => existsSync(witness))
  await new Promise(r => setTimeout(r, 3000))
  rmSync(witness)
  replaced = () => existsSync(witness)
}
// Ce qu'une mise à jour précédente laisse derrière elle ne doit pas bloquer la suivante.
const old = mac && join(homedir(), 'Library/Application Support/Basalt/maj/ancien.app')
if (old) run('ditto', '/Applications/Basalt.app', old)
const data = readFileSync(file)
const server = createServer((req, res) => {
  if (req.url.endsWith(name)) return res.end(data)
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://github.com', assets: [{ name, size: data.length, digest: `sha256:${createHash('sha256').update(data).digest('hex')}`, browser_download_url: `http://127.0.0.1:${server.address().port}/${name}` }] }))
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const app = await _electron.launch({ executablePath: exe, env: { ...process.env, BASALT_UPDATES: `http://127.0.0.1:${server.address().port}/` } })
const log = join(await app.evaluate(({ app }) => app.getPath('userData')), 'demarrage.log'), first = app.process().pid
const w = await app.firstWindow()
// Les boutons sont cherchés par leur nom français, quelle que soit la langue de la machine.
await w.evaluate(() => window.basalt.saveSettings({ language: 'fr' })).catch(() => {})
await w.getByText('Basalt 99.0.0 est disponible').waitFor()
await w.screenshot({ path: 'smoke/mise-a-jour.png' })
const closed = new Promise(r => app.process().once('exit', r)), before = Date.now()
await w.locator('dialog[open]').waitFor({ timeout: 5000 }).then(() => w.keyboard.press('Escape'), () => {})
await w.getByRole('button', { name: 'Mettre à jour' }).click()
w.locator('.toast[data-error], .task[data-status=error]').waitFor({ timeout: 0 }).then(async () => console.log('ERREUR', await w.locator('.toast, .task').allInnerTexts()), () => {})
await Promise.race([closed, new Promise((_, ko) => setTimeout(() => ko(new Error('Basalt ne se ferme pas')), 120_000))])
console.log('ok : Basalt se ferme')
await until('application remplacée', replaced)
await until('Basalt redémarré', () => statSync(log).birthtimeMs && /fenêtre affichée/.test(readFileSync(log, 'utf8')) && !/installation de/.test(readFileSync(log, 'utf8')) && statSync(log).mtimeMs > before)
if (mac) {
  await until('restes effacés', () => !existsSync(join(old, '..')))
  const pids = run('pgrep', '-f', exe).split('\n').map(Number)
  if (pids.includes(first)) throw new Error("L'ancien Basalt tourne encore")
  run('codesign', '--verify', '--deep', '--strict', '/Applications/Basalt.app')
}
console.log('Mise à jour réussie')
process.exit(0)
