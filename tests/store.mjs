// Essai jetable : Basalt installé comme une application du Store.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const { APPDATA, LOCALAPPDATA, PFN, USERPROFILE } = process.env, apart = join(LOCALAPPDATA, 'Packages', PFN, 'LocalCache', 'Roaming'), sleep = ms => new Promise(r => setTimeout(r, ms))
const say = (what, x) => console.log(`>> ${what} : ${typeof x === 'string' ? x : JSON.stringify(x)}`)
let b
for (let i = 0; i < 60 && !b; i++) { b = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.PORT ?? 9333}`).catch(() => null); if (!b) await sleep(1000) }
if (!b) { say('ouverture', 'jamais'); process.exit(1) }
let w; for (let i = 0; i < 30 && !w; i++) { w = b.contexts()[0].pages().find(p => !p.url().startsWith('devtools')); await sleep(1000) }
await w.waitForSelector('.app', { timeout: 60_000 }); say('ouverture', 'ok')
const call = (name, ...a) => w.evaluate(([n, a]) => window.basalt[n](...a).then(v => ({ v }), e => ({ e: String(e.message) })), [name, a])
const where = p => ({ appdata: existsSync(join(APPDATA, p)), apart: existsSync(join(apart, p)), perso: existsSync(join(USERPROFILE, p.replace('Basalt/data', 'Basalt'))) })
say('réglages rangés', where('Basalt'))
const ids = []
for (const [loader, mc] of process.env.SERVEUR ? [] : [['fabric', '1.21.11'], ['forge', '1.20.1']]) {
  const c = await call('createInstance', { name: loader, mcVersion: mc, loader }); if (c.e) { say('instance', c.e); continue }
  ids.push(c.v.id)
  const p = await call('play', c.v.id, true); say(`${loader} ${mc} lancé`, p.e ?? 'ok')
  let l = []; for (let i = 0; i < 90; i++) { l = (await call('logs', c.v.id)).v ?? []; if (l.some(x => /Setting user|atlas|OpenGL|pixel format|GLFW/.test(x))) break; await sleep(2000) }
  say(`${loader} journal`, l.filter(x => /Setting user|atlas|OpenGL|pixel format|GLFW|Exception/.test(x)).slice(0, 4).concat(l.length ? [] : ['vide']))
  await call('stop', c.v.id); await sleep(2000)
  say(`${loader} fichiers`, where(`Basalt/data/instances/${c.v.id}/minecraft/logs/latest.log`))
}
if (!process.env.SERVEUR) {
say('mise à jour cherchée', await call('checkApp'))
const o = await call('playOfficial', ids[0]); say('launcher officiel', o.e ?? 'ok')
const mc = '.minecraft'
say('versions vues par le launcher officiel', where(mc + '/versions'))
say('profil visible de dehors', /basalt/i.test(readFileSync(join(APPDATA, mc, 'launcher_profiles.json'), 'utf8')))
const mine = Object.values(JSON.parse(readFileSync(join(APPDATA, mc, 'launcher_profiles.json'), 'utf8')).profiles).find(p => /basalt/i.test(p.name + p.lastVersionId))
say('dossier du jeu pour le launcher officiel', { gameDir: mine?.gameDir, visible: !!mine?.gameDir && existsSync(mine.gameDir), mods: !!mine?.gameDir && existsSync(join(mine.gameDir, 'mods')) })
say('versions dehors', existsSync(join(APPDATA, mc, 'versions')) ? readdirSync(join(APPDATA, mc, 'versions')) : [])
}
const h = await call('createHost', { name: 'S', mcVersion: '1.21.11', loader: 'vanilla', memoryMb: 1500, props: {}, eula: true }); say('serveur', h.e ?? 'créé')
if (h.v) {
  const st = await call('startHost', h.v.id); say('démarrage', st.e ?? 'ok')
  let live; for (let i = 0; i < 45; i++) { live = (await call('state')).v.hosts[0].live; if (live.status === 'running') break; await sleep(2000) }
  say('serveur ouvert', live)
  const s = (await call('state')).v; say('explication', s.crashes?.[h.v.id] ?? 'aucune'); say('tâches', s.tasks)
  say('journal du serveur', ((await call('logs', h.v.id)).v ?? []).slice(-25))
  say('port joignable', await new Promise(ok => { const s = connect(h.v.host.port, '127.0.0.1', () => { s.destroy(); ok(true) }); s.on('error', e => ok(e.code)) }))
  await call('stopHost', h.v.id); await sleep(5000)
}
await w.screenshot({ path: 'store.png' }).catch(() => {})
process.exit(0)
