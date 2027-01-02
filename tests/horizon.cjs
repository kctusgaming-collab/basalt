#!/usr/bin/env node
// Faux Horizon pour les essais : mêmes commandes et mêmes réponses que le vrai launcher, sans jeu.
const fs = require('node:fs'), { join } = require('node:path'), dir = 'DOSSIER'
const args = process.argv.slice(2), has = f => fs.existsSync(join(dir, f)), put = (f, d = '') => fs.writeFileSync(join(dir, f), d), log = (...a) => fs.appendFileSync(join(dir, 'appels'), JSON.stringify(a) + '\n')
const made = () => fs.readdirSync(dir).filter(f => /^h\d+$/.test(f)).map(id => ({ id, name: fs.readFileSync(join(dir, id, 'nom'), 'utf8'), kind: 'created', home: join(dir, id), java: null, version: has(join(id, 'version')) ? fs.readFileSync(join(dir, id, 'version'), 'utf8') : null })), all = () => [{ id: 'default', name: 'Horizon', kind: 'default', home: join(dir, 'x'), java: null }, ...made()]
log(...args)
if (has('panne')) { console.error('error: pas de réseau'); process.exit(1) }
const c = args.filter(a => a !== '--json').join(' ')
if (c === 'account list') console.log(JSON.stringify(has('sans-compte') ? { accounts: [], sign_in_configured: true, owner: false } : { accounts: [{ name: 'Alex', uuid: '1', selected: false }, { name: 'Steve', uuid: '2', selected: true }], sign_in_configured: true, owner: true }, null, 2))
else if (c === 'instance list') console.log(JSON.stringify(all()))
else if (c.startsWith('instance create -- ')) { const id = `h${made().length + 1}`; fs.mkdirSync(join(dir, id)); put(join(id, 'nom'), args.at(-1)) }
else if (c === 'versions --installed') console.log(has('pret') ? '* v1  prepared' : has('v1') ? '* v1  not prepared' : 'No version is installed.')
else if (c === 'install latest --download-only') { if (has('lent')) setTimeout(() => {}, 60_000); else { put('v1'); console.log(JSON.stringify({ installed: 'v1', prepared: false })) } }
else if (c === 'prepare --download --version=v1') { put('pret'); console.log('v1 is prepared.') }
else if (c.startsWith('mods check --everything -- ')) { const v = { blocs: ['partly', ['12 blocks', '1 item', '3 recipes']], monde: ['works', ['5 worldgen files']], code: ['no', ['3 textures']] }[args.at(-1)]; if (!v) { console.error('error: no version'); process.exit(1) } console.log(JSON.stringify({ verdict: v[0], ports: v[1] })) }
else if (c.startsWith('mods list --instance=')) { const f = join(c.split('=')[1], 'mods'); console.log(JSON.stringify(has(f) ? fs.readFileSync(join(dir, f), 'utf8').trim().split('\n').map(project => ({ project })) : [])) }
else if (c.startsWith('mods install --everything --instance=')) { if (args.at(-1) === 'code') { console.error("error: doesn't run"); process.exit(1) } fs.appendFileSync(join(dir, args[3].split('=')[1], 'mods'), args.at(-1) + '\n') }
else if (args[0] === 'native-build') {
  const id = args.find(a => a.startsWith('--instance=')).slice(11)
  if (!has('pret')) { console.error('error: v1 is not prepared yet'); process.exit(1) }
  if (!args.includes('--trust-native-code')) { console.error('error: Native mods run inside your game with your rights'); process.exit(1) }
  if (has('casse')) { console.error('error: E0425 in src/lib.rs'); process.exit(1) }
  put(join(id, 'version'), `native-${made().length}-${Date.now()}`); console.log('built')
}
else if (args[0] === 'play') {
  const world = args.find(a => a.startsWith('--world='))?.slice(8), id = args.find(a => a.startsWith('--instance='))?.slice(11)
  if (world) fs.writeFileSync(join(dir, id, 'saves', world, 'joué'), '')
  console.log('Jeu ouvert')
  if (has('reste')) { process.on('SIGTERM', () => { log('enregistré'); process.exit(0) }); setTimeout(() => {}, 60_000) }
  else if (has('plante')) { console.error('thread main panicked'); process.exit(3) }
  else log('joué')
} else { console.error(`error: commande inconnue ${c}`); process.exit(2) }
