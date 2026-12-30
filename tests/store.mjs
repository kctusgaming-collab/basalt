// Essaie Basalt installé comme une application du Store. À lancer seulement par .github/workflows/store.yml, sur une machine jetable.
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const { APPDATA, USERPROFILE } = process.env, sleep = ms => new Promise(r => setTimeout(r, ms))
const failed = [], check = (what, ok, x = ok) => { say(what, x); if (!ok) failed.push(what) }
const say = (what, x) => console.log(`>> ${what} : ${typeof x === 'string' ? x : JSON.stringify(x)}`)
let b
for (let i = 0; i < 60 && !b; i++) { b = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null); if (!b) await sleep(1000) }
if (!b) { say('ouverture', 'jamais'); process.exit(1) }
let w; for (let i = 0; i < 30 && !w; i++) { w = b.contexts()[0].pages().find(p => !p.url().startsWith('devtools')); await sleep(1000) }
await w.waitForSelector('.app', { timeout: 60_000 }); say('ouverture', 'ok')
const call = (name, ...a) => w.evaluate(([n, a]) => window.basalt[n](...a).then(v => ({ v }), e => ({ e: String(e.message) })), [name, a])
const home = join(USERPROFILE, 'Basalt'), state = async () => (await call('state')).v
// Une instance de la version téléchargée attend dans AppData.
const first = await state()
check('version du Store reconnue', first.store && first.dataDir === home, first.dataDir)
check('instances à reprendre', first.former === 1, first.former)
const took = await call('takeFormer'); await sleep(1500)
check('instance reprise', !took.e && existsSync(join(home, 'instances', 'ancienne', 'minecraft', 'saves', 'Monde', 'level.dat')), took.e ?? 'ok')
check('copie visible dans Basalt', (await state()).instances.some(i => i.id === 'ancienne'))
check('originale intacte', existsSync(join(APPDATA, 'Basalt', 'data', 'instances', 'ancienne', 'instance.json')))
let id
for (const [loader, mc] of [['fabric', '1.21.11'], ['forge', '1.20.1']]) {
  const c = await call('createInstance', { name: loader, mcVersion: mc, loader }); id ??= c.v?.id
  // Les dépôts de Forge refusent parfois tout pendant une minute : ce n'est pas la faute du paquet.
  let p = c; for (let i = 0; i < 4 && !c.e; i++) { p = await call('play', c.v.id, true); if (!/a répondu (404|5\d\d)/.test(p.e ?? '')) break; say(`${loader}, nouvel essai`, p.e); await sleep(30_000) }
  let l = []; for (let i = 0; i < 150 && !p.e; i++) { l = (await call('logs', c.v.id)).v ?? []; if (l.some(x => /Setting user|atlas|OpenGL|pixel format|GLFW/.test(x))) break; await sleep(2000) }
  check(`${loader} ${mc}`, l.some(x => /Setting user|atlas|OpenGL|pixel format|GLFW/.test(x)), p.e ?? l.slice(-3))
  if (c.v) await call('stop', c.v.id); await sleep(2000)
}
const o = await call('playOfficial', id), mc = join(APPDATA, '.minecraft')
const mine = Object.values(JSON.parse(readFileSync(join(mc, 'launcher_profiles.json'), 'utf8')).profiles)[0]
check('launcher officiel', !o.e && existsSync(join(mc, 'versions', mine?.lastVersionId ?? '?')) && existsSync(join(mine.gameDir, 'mods')), o.e ?? mine)
const h = await call('createHost', { name: 'S', mcVersion: '1.21.11', loader: 'vanilla', memoryMb: 1500, props: {}, eula: true })
let live, st = h.e ? h : await call('startHost', h.v.id)
for (let i = 0; i < 90 && !st.e; i++) { live = (await state()).hosts[0].live; if (live.status === 'running') break; await sleep(2000) }
check('serveur hébergé', live?.status === 'running' && await new Promise(ok => { const s = connect(h.v.host.port, '127.0.0.1', () => { s.destroy(); ok(true) }); s.on('error', () => ok(false)) }), st.e ?? live)
if (h.v) { await call('stopHost', h.v.id); await sleep(5000) }
if (failed.length) { console.log(`Échec : ${failed.join(', ')}`); process.exit(1) }
process.exit(0)
