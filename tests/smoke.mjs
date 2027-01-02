// Ouvre l'application, crée une instance par loader et vérifie que Minecraft démarre (démo officielle).
// Usage : node tests/smoke.mjs [chemin de l'application construite] [part, « 2/3 » pour le deuxième tiers des jeux]
import { mkdtemp, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

const built = process.argv[2] && resolve(process.argv[2])
const data = await mkdtemp(join(tmpdir(), 'basalt-smoke-'))
await mkdir('smoke', { recursive: true })
const app = await _electron.launch({
  colorScheme: null,
  executablePath: built ?? createRequire(import.meta.url)('electron'),
  args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...(built ? [] : ['.'])],
  env: { ...process.env, BASALT_DATA: data },
})
const w = await app.firstWindow()
// Les boutons sont cherchés par leur nom français, quelle que soit la langue de la machine.
await w.evaluate(() => window.basalt.saveSettings({ language: 'fr', rest: false })).catch(() => {})
// La fenêtre du premier lancement s'ouvre toute seule.
await w.getByRole('dialog', { name: 'Comment veux-tu jouer ?' }).waitFor()
await w.keyboard.press('Escape')
const cases = [['Fabric', '1.21.11'], ['NeoForge', '1.21.1'], ['Forge', '1.20.1'], ['Quilt', '1.21.1'], ...(process.platform === 'linux' ? [] : [['NeoForge', '26.4.1'], ['Forge', '26.4.1']])]
const [part, parts] = (process.argv[3] ?? '1/1').split('/').map(Number)
if (!(part >= 1 && part <= parts && parts <= cases.length)) throw new Error('Part invalide, exemple : 2/3')
// Loader dont l'échec est signalé sans bloquer, quand ses serveurs sont en panne. Essayé en dernier, pour ne pas gêner les autres.
const optional = process.env.SMOKE_OPTIONAL
const mine = cases.filter((_, n) => n % parts === part - 1).sort((a, b) => (a[0] === optional) - (b[0] === optional))
console.log(`Jeux essayés : ${mine.map(c => c.join(' ')).join(', ')}`)
const atlas = /Created: \d+x\d+x\d+ .*atlas/
const failed = []
for (const [loader, mc] of mine) {
  let ok = false, shown = false
  try {
    await w.getByRole('button', { name: 'Mes instances' }).first().click()
    await w.getByRole('main').getByRole('button', { name: 'Nouvelle instance' }).first().click()
    await w.waitForFunction(() => document.querySelector('dialog select')?.value)
    await w.getByLabel('Nom').fill(`${loader} ${mc}`)
    await w.getByLabel('Version de Minecraft').selectOption(mc)
    await w.getByRole('radio', { name: loader, exact: true }).check()
    await w.getByRole('button', { name: "Créer l'instance" }).click()
    await w.getByRole('tab', { name: 'Journal' }).click()
    await w.getByRole('button', { name: 'Jouer' }).click()
    await w.getByRole('button', { name: 'Lancer la démo' }).click()
    const log = re => w.locator('.logs', { hasText: re })
    // Les machines de GitHub n'ont pas d'OpenGL : le jeu y démarre, mais ne peut pas ouvrir sa fenêtre.
    // Seul le Mac à puce Apple affiche les versions 26, qui savent s'en passer : là, l'affichage est exigé.
    const noScreen = /does not appear to support OpenGL|suitable pixel format|GLFW window with any profile|Setting user: Demo/
    const strict = !process.env.CI || (process.platform === 'darwin' && process.arch === 'arm64' && mc.startsWith('26.'))
    // Ce délai compte aussi les téléchargements : les machines de GitHub sont parfois très lentes.
    await log(strict ? atlas : new RegExp(`${atlas.source}|${noScreen.source}`)).first().waitFor({ timeout: (loader === optional ? 3 : 7) * 60_000 })
    await w.waitForTimeout(strict ? 5_000 : 15_000)
    shown = await log(atlas).count() > 0
    ok = true
  } catch (e) { console.log(e) } finally {
    await w.screenshot({ path: 'smoke/' + `${loader}-${mc}.png` })
    console.log((await w.locator('.logs').innerText().catch(() => '')).slice(-3000))
    console.log(await w.locator('.tasks, .toast').allInnerTexts())
    const stop = w.getByRole('button', { name: 'Arrêter', exact: true })
    if (await stop.isVisible()) { await stop.click(); await w.waitForTimeout(3000) }
    // Une fenêtre restée ouverte ferait rater aussi les jeux suivants.
    if (await w.locator('dialog[open]').count()) await w.keyboard.press('Escape')
  }
  if (!ok && loader === optional) console.log(`::warning::${loader} ${mc} n'a pas démarré, sans bloquer la sortie`)
  else if (!ok) failed.push(`${loader} ${mc}`)
  console.log(`${loader} ${mc} : ${ok ? shown ? 'Minecraft affiché' : 'Minecraft démarré, sans affichage' : 'échec'}`)
}
// Horizon : installation réelle, puis première question. Son serveur ne dépend pas de nous : une panne n'empêche pas la sortie.
if (process.env.SMOKE_RUST) {
  const said = await w.evaluate(async () => { try { await window.basalt.installRust(); const [i] = (await window.basalt.state()).instances; return JSON.stringify(await window.basalt.rustInfo(i.id)) } catch (e) { return `échec, ${e.message}` } })
  console.log(`${said.startsWith('échec') || !said.includes('"found":true') ? '::warning::' : ''}Horizon : ${said}`)
}
await app.close()
if (failed.length) { console.log(`Échec : ${failed.join(', ')}`); process.exitCode = 1 }
