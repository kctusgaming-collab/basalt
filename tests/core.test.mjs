import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, writeFile, access, mkdir, readdir, rm, utimes } from 'node:fs/promises'
import { createSocket } from 'node:dgram'
import { createServer as createHttp } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import core from '../dist/core/index.cjs'

const temp = () => mkdtemp(join(tmpdir(), 'basalt-'))

test('règles Mojang : la dernière qui correspond gagne', () => {
  const mac = { name: 'osx', arch: 'arm64', version: '24.0' }
  assert.equal(core.allowed(undefined, {}, mac), true)
  assert.equal(core.allowed([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], {}, mac), false)
  assert.equal(core.allowed([{ action: 'allow', os: { name: 'windows' } }], {}, mac), false)
  assert.equal(core.allowed([{ action: 'allow', features: { is_demo_user: true } }], {}, mac), false)
  const range = [{ action: 'allow', os: { versionRange: { min: '10.0.17134' } } }]
  assert.equal(core.allowed(range, {}, { name: 'windows', arch: 'x86_64', version: '10.0.9' }), false)
  assert.equal(core.allowed(range, {}, { name: 'windows', arch: 'x86_64', version: '10.0.22000' }), true)
})

test('Apple Silicon passe par Rosetta sans bibliothèques arm64', () => {
  const mac = { platform: 'darwin', arch: 'arm64', version: '24' }
  assert.equal(core.effectiveTarget(mac, [{ name: 'org.lwjgl:lwjgl:3.2.1' }]).arch, 'x64')
  assert.equal(core.effectiveTarget(mac, [{ name: 'org.lwjgl:lwjgl:3.3.3:natives-macos-arm64' }]).arch, 'arm64')
})

test('Fabric remplace les bibliothèques en double', () => {
  const m = core.mergeLibraries([{ name: 'org.ow2.asm:asm:9.6' }, { name: 'a:b:1' }, { name: 'a:b:1:natives-linux' }], [{ name: 'org.ow2.asm:asm:9.9' }])
  assert.deepEqual(m.map(l => l.name), ['org.ow2.asm:asm:9.9', 'a:b:1', 'a:b:1:natives-linux'])
})

test('les chemins dangereux sont refusés', () => {
  for (const p of ['../x', '/etc/x', 'a/../../x', '..\\x', 'C:\\x', 'C:/x', '']) assert.throws(() => core.safeJoin('/tmp/r', p), undefined, p)
  assert.equal(core.safeJoin('/tmp/r', 'config/a.txt'), resolve('/tmp/r/config/a.txt'))
})

test('le journal XML devient lisible, même coupé en morceaux', () => {
  const out = [], feed = core.logParser(l => out.push(...l))
  const xml = 'brut\n<log4j:Event logger="a" timestamp="1700000000000" level="WARN" thread="main">\n  <log4j:Message><![CDATA[Bonjour <monde>]]></log4j:Message>\n  <log4j:Throwable><![CDATA[Err\n\tat x]]></log4j:Throwable>\n</log4j:Event>\n'
  feed(xml.slice(0, 90)); feed(xml.slice(90))
  assert.equal(out[0], 'brut')
  assert.match(out[1], /^\[\d\d:\d\d:\d\d\] \[WARN\] Bonjour <monde>$/)
  assert.deepEqual(out.slice(2), ['Err', '\tat x'])
})

test('arguments Java entre guillemets', () => assert.deepEqual(core.splitArgs('-Da="b c"  -Xx'), ['-Da=b c', '-Xx']))

test('instances : créer, désactiver un mod, supprimer', async () => {
  const s = new core.Instances(await temp())
  const { id } = await s.create({ name: 'Été / test', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 })
  const jar = s.contentPath(id, 'mod', 'a.jar')
  await core.writeJson(jar, {})
  await s.toggle(id, 'mod', 'a.jar', false)
  await access(jar + '.disabled')
  assert.equal((await s.get(id)).content[0].enabled, false)
  await s.toggle(id, 'mod', 'a.jar', true)
  assert.equal((await s.get(id)).content[0].enabled, true)
  await s.removeContent(id, 'mod', 'a.jar')
  assert.equal((await s.get(id)).content.length, 0)
  assert.throws(() => s.path('../x'))
  assert.throws(() => s.contentPath(id, 'mod', '../x.jar'))
  await s.remove(id)
  assert.equal((await s.list()).length, 0)
})

test('Modrinth : ajoute les dépendances et remplace les anciennes versions', async () => {
  const { createHash } = await import('node:crypto')
  const sha512 = createHash('sha512').update('jar').digest('hex')
  const v = (id, pid, file, deps = [], type = 'release', date = '2026-01-01') => ({ id, project_id: pid, version_number: id, version_type: type, date_published: date, dependencies: deps, files: [{ url: `https://cdn.modrinth.com/${file}`, filename: file, primary: true, size: 3, hashes: { sha512 } }] })
  const dep = [{ dependency_type: 'required', project_id: 'LIB' }, { dependency_type: 'optional', project_id: 'NON' }]
  const versions = { MOD: [v('b2', 'MOD', 'mod-b.jar', [], 'beta', '2026-02-01'), v('m1', 'MOD', 'mod-1.jar', dep)], LIB: [v('l1', 'LIB', 'lib.jar', [{ dependency_type: 'required', project_id: 'MOD' }])] }
  core.setFetch(async url => {
    const u = new URL(url)
    if (u.host === 'cdn.modrinth.com') return new Response('jar')
    const [, , , pid, sub] = u.pathname.split('/')
    return Response.json(sub ? versions[pid] : { id: pid, title: pid, project_type: 'mod' })
  })
  const root = await temp(), s = new core.Instances(root), m = new core.Modrinth(root, s)
  const { id } = await s.create({ name: 'x', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 })
  assert.deepEqual(await m.install(id, 'MOD', 'mod', () => {}), ['MOD', 'LIB'])
  versions.MOD.push(v('m2', 'MOD', 'mod-2.jar', dep, 'release', '2026-03-01'))
  assert.deepEqual(await m.install(id, 'MOD', 'mod', () => {}), ['MOD'])
  assert.deepEqual((await s.get(id)).content.map(c => c.file), ['lib.jar', 'mod-2.jar'])
  core.setFetch(fetch)
})

test('un téléchargement corrompu est refusé', async () => {
  core.setFetch(async () => new Response('mauvais'))
  const path = join(await temp(), 'f')
  await assert.rejects(core.download({ url: 'https://x.test/f', path, sha1: '0'.repeat(40) }), /corrompu/)
  await assert.rejects(access(path))
  core.setFetch(fetch)
})

test('connexion Microsoft : navigateur, PKCE et retour local', async () => {
  const { createHash } = await import('node:crypto')
  let challenge, redirect, back
  core.setFetch(async (url, init) => {
    const u = new URL(url)
    if (u.pathname.endsWith('/token')) {
      const b = new URLSearchParams(init.body)
      assert.equal(b.get('code'), 'CODE')
      assert.equal(b.get('redirect_uri'), redirect)
      assert.equal(createHash('sha256').update(b.get('code_verifier')).digest('base64url'), challenge)
      return Response.json({ access_token: 'ms', refresh_token: 'r' })
    }
    if (u.host === 'user.auth.xboxlive.com') return Response.json({ Token: 'xbl' })
    if (u.host === 'xsts.auth.xboxlive.com') return Response.json({ Token: 'xsts', DisplayClaims: { xui: [{ uhs: 'h' }] } })
    if (u.pathname.endsWith('login_with_xbox')) return Response.json({ access_token: 'mc', expires_in: 86400 })
    return Response.json({ id: 'uuid', name: 'Alex' })
  })
  const account = await core.auth.login('id', url => {
    const q = new URL(url).searchParams
    challenge = q.get('code_challenge'); redirect = q.get('redirect_uri')
    back = (async () => {
      assert.equal((await fetch(`${redirect}/?code=FAUX&state=faux`)).status, 404)
      return (await fetch(`${redirect}/?code=CODE&state=${q.get('state')}`)).text()
    })()
  }, new AbortController().signal)
  assert.equal(account.name, 'Alex')
  assert.match(await back, /revenir dans Basalt/)
  await assert.rejects(fetch(redirect))
  const abort = new AbortController()
  await assert.rejects(core.auth.login('id', () => abort.abort(), abort.signal), /annulée/)
  core.setFetch(fetch)
})

test('mondes : nom, sauvegarde et restauration sans écrasement', async () => {
  const { gzipSync } = await import('node:zlib')
  const s = new core.Instances(await temp()), saves = new core.Saves(s)
  const { id } = await s.create({ name: 'm', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 })
  const dir = s.child(id, 'saves', 'monde')
  await mkdir(join(dir, 'region'), { recursive: true })
  const name = Buffer.from('Île perdue')
  await writeFile(join(dir, 'level.dat'), gzipSync(Buffer.concat([Buffer.from([8, 0, 9]), Buffer.from('LevelName'), Buffer.from([0, name.length]), name])))
  await writeFile(join(dir, 'region', 'r.0.0.mca'), 'avant')
  assert.equal((await saves.list(id)).worlds[0].name, 'Île perdue')
  await saves.backup(id, 'monde')
  await writeFile(join(dir, 'region', 'r.0.0.mca'), 'après')
  const [b] = (await saves.list(id)).backups
  assert.equal(b.world, 'monde')
  const restored = await saves.restore(id, b.file)
  assert.equal(await readFile(join(s.child(id, 'saves', restored), 'region', 'r.0.0.mca'), 'utf8'), 'avant')
  assert.equal(await readFile(join(dir, 'region', 'r.0.0.mca'), 'utf8'), 'après')
  assert.equal((await saves.list(id)).worlds.length, 2)
  await assert.rejects(saves.restore(id, '../x.zip'))
  const copy = await s.duplicate(id)
  await access(join(s.child(copy.id, 'saves', 'monde'), 'level.dat'))
  assert.equal((await saves.list(copy.id)).backups.length, 0)
})

test('mises à jour : garde un mod désactivé, export et réimport', async () => {
  const { createHash } = await import('node:crypto')
  const { cp } = await import('node:fs/promises')
  const h = t => createHash('sha512').update(t).digest('hex')
  const v = (id, text, date) => ({ id, project_id: 'P', version_number: id, version_type: 'release', date_published: date, dependencies: [], files: [{ url: `https://cdn.modrinth.com/${text}`, filename: `${text}.jar`, primary: true, size: text.length, hashes: { sha512: h(text) } }] })
  const v1 = v('1', 'vieux', '2026-01-01'), v2 = v('2', 'neuf', '2026-02-01')
  core.setFetch(async (url, init) => {
    const u = new URL(url)
    if (u.host === 'cdn.modrinth.com') return new Response(u.pathname.slice(1))
    const body = init?.body && JSON.parse(init.body)
    if (u.pathname.endsWith('/version_files/update')) return Response.json(Object.fromEntries(body.hashes.map(x => [x, v2])))
    if (u.pathname.endsWith('/version_files')) return Response.json(Object.fromEntries([v1, v2].map(x => [x.files[0].hashes.sha512, x]).filter(([k]) => body.hashes.includes(k))))
    if (u.pathname.endsWith('/version/2')) return Response.json(v2)
    if (u.pathname.endsWith('/projects')) return Response.json([{ id: 'P', title: 'Projet' }])
    return Response.json({ id: 'P', title: 'Projet' })
  })
  const root = await temp(), s = new core.Instances(root), m = new core.Modrinth(root, s)
  const { id } = await s.create({ name: 'x', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 })
  await core.writeJson(join(s.gameDir(id), 'config', 'a.json'), { ok: 1 })
  await core.writeJson(join(root, 'perso.jar'), {})
  await m.addFile(id, join(root, 'perso.jar'))
  await writeFile(join(s.gameDir(id), 'mods', 'vieux.jar'), 'vieux')
  await s.toggle(id, 'mod', 'vieux.jar', false)
  const updates = await m.checkUpdates(id)
  assert.deepEqual(updates.map(u => [u.file, u.from, u.to]), [['vieux.jar', '1', '2']])
  await m.applyUpdates(id, await m.plan(updates), () => {})
  const c = (await s.get(id)).content.find(c => c.projectId === 'P')
  assert.deepEqual([c.file, c.enabled, c.versionId], ['neuf.jar', false, '2'])
  await s.toggle(id, 'mod', 'neuf.jar', true)
  const out = join(root, 'x.mrpack')
  await m.exportPack(id, out, '0.20.1')
  const back = await m.importPack(out, 2048, () => () => {})
  assert.deepEqual(back.content.map(c => c.file).sort(), ['neuf.jar', 'perso.jar'])
  assert.equal(back.loaderVersion, '0.20.1')
  await access(join(s.gameDir(back.id), 'config', 'a.json'))
  core.setFetch(fetch)
})

test('diagnostic des plantages', () => {
  const d = core.explain(['[10:00:00] [ERROR] Incompatible mods found!', '\t - Install fabric-api, any version.', '\t - Install fabric-api, any version.'])
  assert.deepEqual(d.details, ['Install fabric-api, any version.'])
  assert.match(core.explain(['java.lang.OutOfMemoryError: Java heap space']).title, /mémoire/)
  assert.match(core.explain(['rien']).title, /erreur/)
})

test('NeoForge : version du jeu déduite de son numéro', () => {
  for (const [v, mc] of [['21.1.200', '1.21.1'], ['21.0.167', '1.21'], ['20.4.253', '1.20.4'], ['26.1.0.19-beta', '26.1'], ['26.4.1.7-beta', '26.4.1']]) assert.equal(core.neoforgeGame(v), mc)
})

test('Forge : la version conseillée passe avant la plus récente', async () => {
  core.setFetch(async url => String(url).endsWith('.xml')
    ? new Response('<version>1.12.2-14.23.5.2859</version><version>1.12.2-14.23.5.2864</version><version>1.7.10-10.13.4.1614-1.7.10</version><version>1.7.10_pre4-10.12.2.1149-prerelease</version>')
    : Response.json({ promos: { '1.12.2-recommended': '14.23.5.2859' } }))
  const root = await temp()
  assert.equal(await core.latestLoader(root, 'forge', '1.12.2'), '14.23.5.2859')
  assert.deepEqual((await core.loaderVersions(root, 'forge', '1.12.2')).map(v => v.version), ['14.23.5.2864', '14.23.5.2859'])
  assert.deepEqual((await core.loaderVersions(root, 'forge', '1.7.10')).map(v => v.version), ['10.13.4.1614'])
  await assert.rejects(core.latestLoader(root, 'forge', '1.6.4'), /pas disponible/)
  core.setFetch(fetch)
})

test('Forge : dépendance manquante expliquée', () => {
  const d = core.explain(["Missing or unsupported mandatory dependencies:", "\tMod ID: 'geckolib', Requested by: 'dragons', Expected range: '[4,)', Actual version: '[MISSING]'"])
  assert.match(d.details[0], /« dragons » a besoin de « geckolib » \[4,\), qui manque/)
})

test('sans compte, la démo est toujours demandée, et jamais en dernier', () => {
  const g = { classpath: [], json: { id: '1.12.2', assetIndex: { id: '1.12' }, minecraftArguments: '--username ${auth_player_name}' } }
  const forge = { mainClass: 'L', libraries: [], minecraftArguments: '--username ${auth_player_name} --tweakClass T' }
  const demo = core.buildArgs({ memoryMb: 1024, jvmArgs: '' }, g, forge, '/g', null)
  assert.deepEqual(demo.slice(demo.indexOf('L')), ['L', '--demo', '--username', 'Demo', '--tweakClass', 'T'])
  assert.ok(!core.buildArgs({ memoryMb: 1024, jvmArgs: '' }, g, forge, '/g', { name: 'A', uuid: 'u', token: 't' }).includes('--demo'))
})

test('serveur au lancement et plein écran', () => {
  const session = { name: 'A', uuid: 'u', token: 't' }, inst = { memoryMb: 1024, jvmArgs: '', server: 'play.exemple.fr', fullscreen: true }
  const quick = { rules: [{ action: 'allow', features: { is_quick_play_multiplayer: true } }], value: ['--quickPlayMultiplayer', '${quickPlayMultiplayer}'] }
  const json = game => ({ classpath: [], json: { id: 'x', mainClass: 'M', assetIndex: { id: 'x' }, arguments: { jvm: [], game } } })
  const after = a => a.slice(a.indexOf('M') + 1)
  assert.deepEqual(after(core.buildArgs(inst, json([quick]), null, '/g', session)), ['--fullscreen', '--quickPlayMultiplayer', 'play.exemple.fr:25565'])
  assert.deepEqual(after(core.buildArgs({ ...inst, server: 'a.fr:7000' }, json([]), null, '/g', session)), ['--fullscreen', '--server', 'a.fr', '--port', '7000'])
  assert.deepEqual(after(core.buildArgs(inst, json([quick]), null, '/g', session, 'monde')), ['--fullscreen'])
  assert.deepEqual(after(core.buildArgs(inst, json([quick]), null, '/g', null)), ['--fullscreen'])
  for (const bad of ['--demo', 'a b', 'a:99999', 'http://a.fr']) assert.equal(core.parseServer(bad), null)
})

test('sauvegardes automatiques : seulement si le monde a changé, 5 gardées, les manuelles intactes', async () => {
  const s = new core.Instances(await temp()), saves = new core.Saves(s)
  const { id } = await s.create({ name: 'a', mcVersion: '1.21.1', loader: 'vanilla', memoryMb: 1024 })
  const dir = s.child(id, 'saves', 'monde'), zips = join(s.path(id), 'backups')
  await mkdir(dir, { recursive: true }); await mkdir(zips, { recursive: true })
  await writeFile(join(dir, 'level.dat'), 'x')
  for (let i = 1; i <= 6; i++) {
    const f = join(zips, `monde 2020-01-0${i} 00-00-00 auto.zip`)
    await writeFile(f, ''); await utimes(f, i, i)
  }
  await writeFile(join(zips, 'monde 2019-01-01 00-00-00.zip'), '')
  assert.equal(await saves.autoBackup(id), 1)
  assert.equal(await saves.autoBackup(id), 0)
  const { backups } = await saves.list(id)
  assert.equal(backups.filter(b => b.auto).length, 5)
  assert.equal(backups.filter(b => !b.auto).length, 1)
  assert.equal(await saves.restore(id, backups.find(b => b.auto).file), 'monde (restauré)')
})

test('réglages Minecraft repris, jamais depuis une version plus récente', async () => {
  const s = new core.Instances(await temp()), make = (name, mcVersion) => s.create({ name, mcVersion, loader: 'vanilla', memoryMb: 1024 })
  const old = await make('a', '1.20.1'), recent = await make('b', '1.21.11'), fresh = await make('c', '1.21.1')
  await writeFile(join(s.gameDir(old.id), 'options.txt'), 'lang:fr_fr\nresourcePacks:["x"]\nfov:0.5')
  await writeFile(join(s.gameDir(recent.id), 'options.txt'), 'lang:de_de')
  await s.copyOptions(fresh.id)
  assert.equal(await readFile(join(s.gameDir(fresh.id), 'options.txt'), 'utf8'), 'lang:fr_fr\nfov:0.5')
})

test('mise à jour de Basalt : version plus récente, bon fichier, empreinte exigée', async () => {
  const file = (name, digest = `sha256:${'a'.repeat(64)}`, host = 'https://github.com/kctusgaming-collab/basalt/releases/') => ({ name, digest, size: 5, browser_download_url: host + name })
  const answer = (tag, assets) => core.setFetch(async () => Response.json({ tag_name: tag, html_url: 'https://github.com/x', assets }))
  const mac = 'Basalt-0.6.0-mac-universal.zip', win = 'Basalt-0.6.0-win-x64.exe'
  try {
    answer('v0.6.0', [file('Basalt-0.6.0-mac-universal.dmg'), file(mac), file(win)])
    assert.ok((await core.findUpdate('0.5.0', 'darwin')).url.endsWith(mac))
    assert.ok((await core.findUpdate('0.5.0', 'win32')).url.endsWith(win))
    assert.equal(await core.findUpdate('0.6.0', 'darwin'), null)
    assert.equal(await core.findUpdate('0.10.0', 'darwin'), null)
    for (const assets of [[], [file(mac, null)], [file(mac, undefined, 'https://github.com/autre/depot/')]]) {
      answer('v0.6.0', assets)
      assert.equal(await core.findUpdate('0.5.0', 'darwin'), null)
    }
    core.setFetch(async () => new Response('', { status: 404 }))
    assert.equal(await core.findUpdate('0.5.0', 'darwin'), null)
  } finally { core.setFetch(fetch) }
})

test('launcher officiel : profil ajouté sans toucher aux autres, fichier illisible refusé', async () => {
  const dir = await temp(), file = join(dir, 'launcher_profiles.json')
  const inst = { id: 'a-1', name: 'Mon pack', mcVersion: '1.21.1', loader: 'vanilla', memoryMb: 3072, jvmArgs: '-Dx=1', created: 0 }
  const add = () => core.addToOfficial({ inst, root: dir, gameDir: '/jeu', mojang: null, dir, step: () => () => {} })
  await assert.rejects(add(), /launcher officiel/)
  await writeFile(file, '{abîmé')
  await assert.rejects(add(), /illisibles/)
  assert.equal(await readFile(file, 'utf8'), '{abîmé')
  await writeFile(file, JSON.stringify({ profiles: { moi: { name: 'x' } }, settings: { a: 1 }, version: 3 }))
  await add(); await add()
  const d = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual([d.profiles.moi, d.settings, d.version, Object.keys(d.profiles).length], [{ name: 'x' }, { a: 1 }, 3, 2])
  const p = d.profiles['basalt-a-1']
  assert.deepEqual([p.lastVersionId, p.gameDir, p.javaArgs], ['1.21.1', '/jeu', '-Xmx3072M -Dx=1'])
})

test('import : lit chaque launcher et copie sans rien modifier', async () => {
  const home = await temp(), root = join(home, 'basalt'), tmp = join(root, 'tmp')
  const put = async (path, data = '') => { const p = join(home, path); await mkdir(join(p, '..'), { recursive: true }); await writeFile(p, typeof data === 'string' ? data : JSON.stringify(data)); return p }
  // Prism, avec des instances rangées ailleurs.
  await put('prism/prismlauncher.cfg', '[General]\nInstanceDir=' + join(home, 'ailleurs').replaceAll('\\', '/') + '\n')
  await put('ailleurs/A/mmc-pack.json', { formatVersion: 1, components: [{ uid: 'net.minecraft', version: '1.21.1' }, { uid: 'net.neoforged', version: '21.1.200' }] })
  await put('ailleurs/A/instance.cfg', '[General]\nname=\\x00c9t\\x00e9\nOverrideMemory=true\nMaxMemAlloc=6144\ntotalTimePlayed=90\n')
  await put('ailleurs/A/.minecraft/options.txt', 'fov:1')
  await put('ailleurs/Q/mmc-pack.json', { components: [{ uid: 'net.minecraft', version: '1.20.4' }, { uid: 'com.mumfrey.liteloader', version: '1' }] })
  await put('ailleurs/Q/minecraft/options.txt')
  await put('ailleurs/abimee/mmc-pack.json', '{')
  const prism = await core.scanFolder(join(home, 'prism'), tmp, 'Prism Launcher')
  const a = prism.find(i => i.name === 'Été'), q = prism.find(i => i.name === 'Q')
  assert.equal(prism.length, 2)
  assert.deepEqual([a.mcVersion, a.loader, a.loaderVersion, a.memoryMb, a.playSeconds], ['1.21.1', 'neoforge', '21.1.200', 6144, 90])
  assert.match(q.problem, /liteloader/i)
  // CurseForge, ATLauncher, GDLauncher.
  await put('cf/Instances/Pack/minecraftinstance.json', { name: 'Pack', gameVersion: '1.20.1', baseModLoader: { name: 'forge-47.2.0' }, lastPlayed: '0001-01-01T00:00:00' })
  await put('cf/Instances/Fab/minecraftinstance.json', { name: 'Fab', gameVersion: '1.21.1', baseModLoader: { name: 'fabric-0.16.0-1.21.1' } })
  assert.deepEqual((await core.scanFolder(join(home, 'cf'), tmp)).map(i => [i.name, i.loader, i.loaderVersion, i.lastPlayed]), [['Fab', 'fabric', '0.16.0', undefined], ['Pack', 'forge', '47.2.0', undefined]])
  await put('atl/instances/X/instance.json', { id: '1.20.1', launcher: { name: 'Atl', loaderVersion: { type: 'Forge', version: '1.20.1-47.2.0' } } })
  assert.deepEqual((await core.scanFolder(join(home, 'atl'), tmp)).map(i => [i.launcher, i.name, i.loader, i.loaderVersion]), [['ATLauncher', 'Atl', 'forge', '47.2.0']])
  await put('gdl/data/instances/G/instance.json', { name: 'Gdl', game_configuration: { version: { release: '1.21.1', modloaders: [{ type: 'Fabric', version: '0.16.0' }] } } })
  await put('gdl/data/instances/G/instance/options.txt')
  assert.deepEqual((await core.scanFolder(join(home, 'gdl'), tmp)).map(i => [i.launcher, i.name, i.loader]), [['GDLauncher', 'Gdl', 'fabric']])
  // Launcher officiel : ses propres fichiers ne sont pas copiés, ceux du joueur si.
  await put('mc/launcher_profiles.json', { profiles: {
    v: { name: 'Vanille', type: 'custom', lastVersionId: '1.21.1' }, f: { name: 'Fabric', type: 'custom', lastVersionId: 'fabric-loader-0.16.0-1.21.1' },
    o: { name: 'Opti', type: 'custom', lastVersionId: '1.20.1-OptiFine' }, 'basalt-x': { name: 'Moi', type: 'custom', lastVersionId: '1.21.1' } } })
  await put('mc/versions/1.20.1-OptiFine/1.20.1-OptiFine.json', { inheritsFrom: '1.20.1' })
  await put('mc/versions/1.21.1/1.21.1.jar', 'jar'); await put('mc/launcher_accounts.json', 'secret')
  await put('mc/saves/Monde/level.dat', 'monde'); await put('mc/saves/Monde/session.lock'); await put('mc/options.txt', 'fov:1')
  const mc = await core.scanFolder(join(home, 'mc'), tmp)
  assert.deepEqual(mc.map(i => [i.name, i.loader, !!i.problem]), [['Fabric', 'fabric', false], ['Opti', 'vanilla', true], ['Vanille', 'vanilla', false]])
  const instances = new core.Instances(root), o = { root, instances, modrinth: new core.Modrinth(root, instances), memoryMb: 2048, known: ['1.21.1'], step: () => () => {} }
  const made = await core.importForeign({ ...o, from: mc[2] }), dir = instances.gameDir(made.id)
  assert.equal(await readFile(join(dir, 'saves/Monde/level.dat'), 'utf8'), 'monde')
  for (const f of ['versions', 'launcher_accounts.json', 'launcher_profiles.json', 'saves/Monde/session.lock']) await assert.rejects(access(join(dir, f)))
  assert.equal(await readFile(join(home, 'mc/saves/Monde/level.dat'), 'utf8'), 'monde')
  await assert.rejects(core.importForeign({ ...o, from: q }), /liteloader/i)
  await assert.rejects(core.importForeign({ ...o, known: [], from: mc[2] }), /n'existe pas/)
  assert.equal((await instances.list()).length, 1)
})

test('import : lit la base de Modrinth App, ancienne et nouvelle', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  for (const recent of [true, false]) {
    const dir = await temp(), db = new DatabaseSync(join(dir, 'app.db'))
    // Le journal reste ouvert, comme quand l'application tourne.
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE settings (custom_dir TEXT); INSERT INTO settings VALUES (NULL)")
    if (recent) db.exec(`CREATE TABLE instances (id, path, applied_content_set_id, name, icon_path, last_played, submitted_time_played, recent_time_played);
      CREATE TABLE instance_content_sets (id, game_version, loader, loader_version);
      INSERT INTO instances VALUES ('i', 'Mon pack', 's', 'Mon pack', NULL, 1780000000, 60, 5); INSERT INTO instance_content_sets VALUES ('s', '1.21.1', 'fabric', '0.16.0')`)
    else db.exec(`CREATE TABLE profiles (path, name, icon_path, last_played, submitted_time_played, recent_time_played, game_version, mod_loader, mod_loader_version);
      INSERT INTO profiles VALUES ('Mon pack', 'Mon pack', NULL, 1780000000, 60, 5, '1.21.1', 'fabric', '0.16.0')`)
    await mkdir(join(dir, 'profiles', 'Mon pack'), { recursive: true })
    const [i] = await core.scanFolder(dir, join(dir, 'tmp'))
    db.close()
    assert.deepEqual([i.launcher, i.name, i.mcVersion, i.loader, i.loaderVersion, i.playSeconds, i.lastPlayed], ['Modrinth App', 'Mon pack', '1.21.1', 'fabric', '0.16.0', 65, 1780000000000])
  }
})

const jar = async (dir, name, files) => { const p = join(dir, name); await core.writeZip(p, Object.entries(files).map(([n, d]) => ({ name: n, data: Buffer.from(d) }))); return p }

test('annuler une mise à jour remet les anciens fichiers et leur état', async () => {
  const root = await temp(), instances = new core.Instances(root), { id } = await instances.create({ name: 'A', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 1024 })
  const mods = join(instances.gameDir(id), 'mods'), stage = join(root, 'tmp', 's')
  await mkdir(mods, { recursive: true })
  for (let n = 1; n <= 7; n++) {
    if (n === 1) { await writeFile(join(mods, 'a-1.jar'), '1'); await writeFile(join(mods, 'b-1.jar.disabled'), '1') }
    const inst = await instances.get(id)
    await mkdir(stage, { recursive: true }); await writeFile(join(stage, '0'), String(n + 1)); await writeFile(join(stage, '1'), String(n + 1))
    await instances.replace(id, stage, ['a', 'b'].map(x => ({ old: inst.content.find(c => c.file === `${x}-${n}.jar`), item: { kind: 'mod', file: `${x}-${n + 1}.jar`, enabled: true, title: x } })))
  }
  assert.equal((await instances.get(id)).history.length, 5)
  assert.deepEqual((await instances.get(id)).content.map(c => [c.file, c.enabled]), [['a-8.jar', true], ['b-8.jar', false]])
  // Un mod supprimé entre-temps ne revient pas.
  await instances.undo(id)
  assert.equal(await readFile(join(mods, 'a-7.jar'), 'utf8'), '7'); assert.equal(await readFile(join(mods, 'b-7.jar.disabled'), 'utf8'), '7')
  await instances.removeContent(id, 'mod', 'a-7.jar')
  assert.deepEqual(await instances.undo(id), ['b'])
  assert.deepEqual((await instances.get(id)).content.map(c => [c.file, c.enabled]), [['b-6.jar', false]])
  for (let i = 0; i < 3; i++) await instances.undo(id)
  await assert.rejects(instances.undo(id), /Aucune mise à jour/)
})

test('plantage : désigne le mod installé en cause', async () => {
  const root = await temp(), instances = new core.Instances(root), { id } = await instances.create({ name: 'A', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 1024 }), mods = join(instances.gameDir(id), 'mods')
  await jar(mods, 'x.jar', { 'fabric.mod.json': '{"id":"xmod"}', 'fr/x/Main.class': '' })
  await jar(mods, 'y.jar', { 'META-INF/mods.toml': '[[mods]]\nmodId="y_mod"\n[[dependencies.y_mod]]\nmodId="forge"', 'fr/y/Thing.class': '' })
  await jar(mods, 'z.jar', { 'quilt.mod.json': '{"quilt_loader":{"id":"zmod"}}' })
  const say = async (...lines) => (await core.diagnose(instances, await instances.get(id), lines)).mods?.map(m => m.file)
  assert.deepEqual(await say("Could not execute entrypoint stage 'main' due to errors, provided by 'xmod' at 'fr.x.Main'!"), ['x.jar'])
  assert.deepEqual(await say('Incompatible mods found!', "\t - Mod 'Z' (zmod) 1.0 requires any version of fabric-api, which is missing!"), ['z.jar'])
  assert.deepEqual(await say("Missing or unsupported mandatory dependencies:", "\tMod ID: 'geckolib', Requested by: 'y_mod', Expected range: '[4,)', Actual version: '[MISSING]'"), ['y.jar'])
  assert.deepEqual(await say('---- Minecraft Crash Report ----', 'java.lang.NullPointerException: x', '\tat net.minecraft.class_310.method_1(class_310.java:1)', '\tat knot//fr.y.Thing$1.run(Thing.java:3)', '-- System Details --'), ['y.jar'])
  assert.deepEqual(await say('---- Minecraft Crash Report ----', 'java.lang.NullPointerException', '\tat knot//net.minecraft.class_1.handler$zza000$xmod$tick(class_1.java:9)'), ['x.jar'])
  // Rien à reprocher aux mods.
  assert.equal(await say('java.lang.OutOfMemoryError', '\tat fr.y.Thing.run(Thing.java)'), undefined)
  assert.equal(await say('[12:00:00] [main/WARN]: from mod inconnu'), undefined)
})

test('launcher officiel : durée des parties, sans compter deux fois', async () => {
  const dir = await temp(), { gzipSync } = await import('node:zlib'), log = '[23:59:50] [main/INFO]: Loading\nsuite\n[00:01:00] [Render thread/INFO]: Stopping!\n'
  await mkdir(join(dir, 'logs')); await writeFile(join(dir, 'logs', 'latest.log'), log)
  const [a] = await core.officialRuns(dir, 0)
  assert.deepEqual([a.seconds, a.current], [70, true])
  await writeFile(join(dir, 'logs', '2026-12-29-1.log.gz'), gzipSync(log)); await writeFile(join(dir, 'logs', 'latest.log'), '[29Dec2026 10:00:00.123] [main/INFO]: x\n[29Dec2026 10:00:09.000] [main/INFO]: y')
  const runs = await core.officialRuns(dir, 0)
  assert.equal(runs.find(r => !r.current).key, a.key)
  assert.equal(runs.find(r => r.current).seconds, 9)
  assert.deepEqual(await core.officialRuns(dir, Date.now() + 60_000), [])
})

test('CurseForge : modpack, fichiers réservés au site, dépendances et mises à jour', async () => {
  const { createHash } = await import('node:crypto'), sha1 = s => createHash('sha1').update(s).digest('hex'), root = await temp(), instances = new core.Instances(root), modrinth = new core.Modrinth(root, instances)
  const mod = (id, name, classId = 6) => ({ id, name, slug: name.toLowerCase(), summary: '', downloadCount: 1, dateModified: '', classId, logo: null, authors: [] })
  const file = (id, modId, o = {}) => ({ id, modId, displayName: `v${id}`, fileName: `f${id}.jar`, releaseType: 1, fileDate: `2026-01-${id}`, fileLength: 2, downloadUrl: `https://edge.forgecdn.net/files/${id}`, hashes: [{ algo: 1, value: sha1(String(id)) }], gameVersions: ['1.21.1', 'Fabric'], dependencies: [], ...o })
  const mods = { 1: mod(1, 'Un'), 2: mod(2, 'Deux'), 3: mod(3, 'Trois'), 4: mod(4, 'Pack', 12) }
  const files = { 10: file(10, 1), 11: file(11, 1, { dependencies: [{ modId: 3, relationType: 3 }, { modId: 2, relationType: 2 }] }), 20: file(20, 2, { downloadUrl: null }), 21: file(21, 2, { downloadUrl: null }), 30: file(30, 3), 40: file(40, 4, { fileName: 't.zip' }) }
  let refuse = false
  core.setFetch(async (url, init = {}) => {
    const u = new URL(url), ok = data => new Response(JSON.stringify(data)), body = init.body && JSON.parse(init.body)
    // Les fichiers demandent la clé, qui ne doit aller nulle part ailleurs.
    if (u.host === 'edge.forgecdn.net') return new Response(u.pathname.split('/').pop(), { status: init.headers['x-api-key'] === 'CLE' ? 200 : 401 })
    if (u.host.endsWith('modrinth.com')) assert.equal(init.headers['x-api-key'], undefined)
    if (u.host === 'cdn.modrinth.com') return new Response('21')
    if (u.host === 'api.modrinth.com') return ok(body?.algorithm === 'sha1' && body.hashes.includes(sha1('21')) ? { [sha1('21')]: { files: [{ url: 'https://cdn.modrinth.com/21', hashes: { sha1: sha1('21') } }] } } : {})
    assert.equal(u.host, 'api.curseforge.com'); assert.equal(init.headers['x-api-key'], 'CLE')
    if (refuse) return new Response('', { status: 403 })
    if (u.pathname === '/v1/mods/files') return ok({ data: body.fileIds.map(i => files[i]).filter(Boolean) })
    if (u.pathname === '/v1/mods') return ok({ data: body.modIds.map(i => mods[i]) })
    const [, , , id, , f] = u.pathname.split('/')
    return ok({ data: f ? files[f] : u.pathname.endsWith('/files') ? Object.values(files).filter(x => x.modId === +id) : mods[id] })
  })
  try {
    const cf = new core.CurseForge(root, instances, modrinth, () => 'CLE'), step = () => () => {}
    const pack = await jar(root, 'pack.zip', { 'manifest.json': JSON.stringify({ manifestType: 'minecraftModpack', name: 'Mon pack', overrides: 'overrides', minecraft: { version: '1.21.1', modLoaders: [{ id: 'fabric-0.16.0', primary: true }] }, files: [[1, 10], [2, 20], [2, 21], [4, 40]].map(([projectID, fileID]) => ({ projectID, fileID, required: true })) }), 'overrides/config/a.txt': 'ok' })
    const inst = await cf.importPack(pack, 2048, step)
    assert.deepEqual([inst.name, inst.loader, inst.loaderVersion], ['Mon pack', 'fabric', '0.16.0'])
    assert.deepEqual(inst.content.map(c => [c.kind, c.file, c.projectId]).sort(), [['mod', 'f10.jar', 'cf:1'], ['mod', 'f21.jar', 'cf:2'], ['resourcepack', 't.zip', 'cf:4']])
    assert.equal(await readFile(join(instances.gameDir(inst.id), 'config/a.txt'), 'utf8'), 'ok')
    assert.deepEqual(inst.missing.map(m => [m.file, m.url]), [['f20.jar', 'https://www.curseforge.com/minecraft/mc-mods/deux/files/20']])
    // Le fichier déposé par le joueur sort de la liste.
    await writeFile(join(instances.gameDir(inst.id), 'mods', 'f20.jar'), 'x')
    assert.equal((await instances.get(inst.id)).missing, undefined)
    const up = await cf.checkUpdates(inst.id)
    assert.deepEqual(up.map(u => u.versionId), ['cf:1:11'])
    await modrinth.applyUpdates(inst.id, await cf.plan(up), () => {})
    assert.ok((await instances.get(inst.id)).content.some(c => c.file === 'f11.jar' && c.versionId === '11'))
    await instances.undo(inst.id)
    assert.ok((await instances.get(inst.id)).content.some(c => c.file === 'f10.jar' && c.versionId === '10'))
    const other = await instances.create({ name: 'B', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 1024 })
    assert.deepEqual(await cf.install(other.id, 'cf:1', 'mod', () => {}), ['Un', 'Trois'])
    refuse = true
    await assert.rejects(cf.details('cf:1'), /refuse cette clé/)
    await assert.rejects(new core.CurseForge(root, instances, modrinth, () => '').details('cf:1'), /clé CurseForge/)
  } finally { core.setFetch((u, i) => fetch(u, i)) }
})

test('modpack : la nouvelle version respecte ce que le joueur a fait, et s\'annule', async () => {
  const root = await temp(), S = new core.Instances(root), F = new core.Instances(join(root, 'tmp', 'x'))
  const pack = async (store, v, files) => {
    const { id } = await store.create({ name: 'Pack', mcVersion: v === 1 ? '1.21.1' : '1.21.4', loader: 'fabric', loaderVersion: `0.${v}`, memoryMb: 1024 }), dir = store.gameDir(id)
    for (const [f, data] of Object.entries(files)) { await mkdir(join(dir, f, '..'), { recursive: true }); await writeFile(join(dir, f), data) }
    await store.update(id, i => { i.pack = { projectId: 'P', versionId: `v${v}`, versionName: `${v}.0`, title: 'Pack' }; for (const c of i.content) if (c.file !== 'libre.jar') c.projectId = c.file.split('-')[0] })
    await core.recordPack(store, id)
    return id
  }
  const id = await pack(S, 1, { 'mods/a-1.jar': 'a1', 'mods/b-1.jar': 'b1', 'mods/c-1.jar': 'c1', 'mods/d-1.jar': 'd1', 'mods/e-1.jar': 'e1', 'mods/vieux-1.jar': 'v', 'mods/libre.jar': 'l1', 'config/x.txt': 'x1', 'config/y.txt': 'y1', 'options.txt': 'o1' })
  const dir = S.gameDir(id), read = f => readFile(join(dir, f), 'utf8').catch(() => null)
  await S.toggle(id, 'mod', 'b-1.jar', false); await S.removeContent(id, 'mod', 'c-1.jar')
  // Le joueur a pris lui-même une autre version de d et de e, ajouté un mod, un réglage et un monde.
  for (const x of ['d', 'e']) { await S.removeContent(id, 'mod', `${x}-1.jar`); await writeFile(join(dir, 'mods', `${x}-9.jar`), `${x}9`) }
  await writeFile(join(dir, 'mods', 'moi.jar'), 'moi'); await writeFile(join(dir, 'config/y.txt'), 'mon y'); await mkdir(join(dir, 'saves/M'), { recursive: true }); await writeFile(join(dir, 'saves/M/level.dat'), 'monde')
  await S.update(id, i => { for (const c of i.content) if (/^[de]-9/.test(c.file)) c.projectId = c.file[0] })
  const seen = async () => { const out = {}; for (const f of ['mods/a-1.jar', 'mods/b-1.jar.disabled', 'mods/c-1.jar', 'mods/d-1.jar', 'mods/d-9.jar', 'mods/e-9.jar', 'mods/vieux-1.jar', 'mods/moi.jar', 'mods/libre.jar', 'config/x.txt', 'config/y.txt', 'options.txt', 'saves/M/level.dat', 'saves/N/level.dat', 'mods/a-2.jar']) out[f] = await read(f); return out }
  const before = await seen(), fiche = (await S.get(id)).content
  const next = await pack(F, 2, { 'mods/a-2.jar': 'a2', 'mods/b-2.jar': 'b2', 'mods/c-2.jar': 'c2', 'mods/d-1.jar': 'd1', 'mods/e-2.jar': 'e2', 'mods/neuf-1.jar': 'n', 'mods/libre.jar': 'l2', 'config/x.txt': 'x2', 'config/y.txt': 'y2', 'options.txt': 'o1', 'saves/M/level.dat': 'du pack', 'saves/N/level.dat': 'nouveau' })
  const inst = await core.applyPack(S, id, F, next)
  assert.deepEqual([inst.mcVersion, inst.loaderVersion, inst.pack.versionName], ['1.21.4', '0.2', '2.0'])
  assert.deepEqual((await S.get(id)).content.map(c => [c.file, c.enabled]).sort(), [['a-2.jar', true], ['b-2.jar', false], ['d-1.jar', true], ['e-2.jar', true], ['libre.jar', true], ['moi.jar', true], ['neuf-1.jar', true]])
  assert.deepEqual([await read('mods/libre.jar'), await read('config/x.txt'), await read('config/y.txt'), await read('saves/M/level.dat'), await read('saves/N/level.dat')], ['l2', 'x2', 'mon y', 'monde', 'nouveau'])
  await S.undo(id)
  assert.deepEqual(await seen(), before)
  const back = await S.get(id)
  assert.deepEqual([back.mcVersion, back.pack.versionName, back.history.length], ['1.21.1', '1.0', 0]); assert.deepEqual(back.content, fiche)
  // Un échec en route ne laisse rien à moitié fait.
  const cassé = await pack(F, 2, { 'mods/a-2.jar': 'a2', 'mods/z-1.jar': 'z' }); F.gameDir = (g => i => g(i))(F.gameDir)
  const list = join(F.path(cassé), 'pack.json'), r = JSON.parse(await readFile(list, 'utf8')); r.files['mods/zz-absent.jar'] = 'x'; await writeFile(list, JSON.stringify(r))
  await assert.rejects(core.applyPack(S, id, F, cassé)); assert.deepEqual(await seen(), before); assert.equal((await S.get(id)).pack.versionName, '1.0')
})

test('changer de version : mods adaptés, désactivés ou ajoutés, puis annulation', async () => {
  const { createHash } = await import('node:crypto'), sha = s => createHash('sha512').update(s).digest('hex')
  const root = await temp(), S = new core.Instances(root), M = new core.Modrinth(root, S), { id } = await S.create({ name: 'A', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16', memoryMb: 1024 }), mods = join(S.gameDir(id), 'mods')
  await mkdir(mods, { recursive: true })
  for (const f of ['a-1.jar', 'b-1.jar.disabled', 'c-1.jar', 'moi.jar', 'large.jar']) await writeFile(join(mods, f), f)
  const v = (p, data, deps = []) => ({ id: `v${p}`, project_id: p, version_number: '2', version_type: 'release', date_published: '2026', game_versions: ['26.1'], loaders: ['fabric'], dependencies: deps.map(d => ({ project_id: d, dependency_type: 'required' })), files: [{ primary: true, url: `https://cdn.modrinth.com/${data}`, filename: data, size: data.length, hashes: { sha512: sha(data) } }] })
  const next = { [sha('a-1.jar')]: v('A', 'a-2.jar', ['N', 'X']), [sha('b-1.jar.disabled')]: v('B', 'b-2.jar'), [sha('large.jar')]: v('L', 'large.jar') }
  core.setFetch(async (url, init = {}) => {
    const u = new URL(url), ok = d => new Response(JSON.stringify(d))
    if (u.host === 'cdn.modrinth.com') return new Response(u.pathname.slice(1))
    if (u.pathname.endsWith('/version_files/update')) { const b = JSON.parse(init.body); assert.deepEqual([b.game_versions, b.loaders], [['26.1'], ['fabric']]); return ok(next) }
    const [, , , p, list] = u.pathname.split('/')
    return ok(list ? p === 'N' ? [v('N', 'n-1.jar')] : [] : { id: p, title: `Projet ${p}` })
  })
  try {
    const inst = await S.get(id), files = async () => Object.fromEntries(await Promise.all((await (await import('node:fs/promises')).readdir(mods)).sort().map(async f => [f, await readFile(join(mods, f), 'utf8')]))), before = await files()
    const found = await M.planMove(inst, '26.1', 'fabric')
    assert.deepEqual(found.off.map(c => c.file).sort(), ['c-1.jar', 'moi.jar'])
    assert.deepEqual((await M.move(id, { mcVersion: '26.1', loader: 'fabric', loaderVersion: '0.20' }, found, () => {})).sort(), ['Projet X', 'c-1', 'moi'])
    const now = await S.get(id)
    assert.deepEqual([now.mcVersion, now.loaderVersion], ['26.1', '0.20'])
    assert.deepEqual(Object.keys(await files()), ['a-2.jar', 'b-2.jar.disabled', 'c-1.jar.disabled', 'large.jar', 'moi.jar.disabled', 'n-1.jar'])
    await S.toggle(id, 'mod', 'moi.jar', true); await S.toggle(id, 'mod', 'n-1.jar', false)
    assert.deepEqual(await S.undo(id), ['Minecraft 1.21.1'])
    assert.deepEqual(await files(), before)
    assert.deepEqual([(await S.get(id)).mcVersion, (await S.get(id)).loaderVersion], ['1.21.1', '0.16'])
    assert.equal((await M.planMove(inst, '1.21.1', 'vanilla')).off.length, 5)
  } finally { core.setFetch((u, i) => fetch(u, i)) }
})

test('skins : collection, formats refusés et envoi', async () => {
  const png = (w, h) => { const b = Buffer.alloc(40); b.writeUInt32BE(0x89504e47, 0); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b }
  const s = new core.Skins(await temp()), a = await s.add(' Mon skin ', png(64, 64), true), b = await s.add('Vieux', png(64, 32), true)
  assert.deepEqual([a.name, a.slim, b.slim, b.old], ['Mon skin', true, false, true])
  await s.update(a.id, { name: '', slim: false }); await s.update(b.id, { slim: true })
  assert.deepEqual((await s.list()).map(x => [x.name, x.slim]), [['Vieux', false], ['Mon skin', false]])
  await assert.rejects(s.add('x', png(128, 128), false), /128 × 128/); await assert.rejects(s.add('x', Buffer.from('non'), false), /PNG/)
  assert.throws(() => s.path('../x'), /inconnu/)
  await s.remove(b.id); assert.equal((await s.list()).length, 1); await assert.rejects(access(s.path(b.id)))
  let status = 200
  core.setFetch(async (url, init) => {
    assert.equal(url, 'https://api.minecraftservices.com/minecraft/profile/skins')
    const r = new Request(url, init), f = await r.formData()
    assert.deepEqual([r.method, r.headers.get('authorization'), f.get('variant'), f.get('file').size], ['POST', 'Bearer T', 'slim', 40]); assert.match(r.headers.get('content-type'), /^multipart/)
    return new Response('{}', { status })
  })
  try { await core.wearSkin('T', png(64, 64), true); status = 429; await assert.rejects(core.wearSkin('T', png(64, 64), true), /trop souvent/) } finally { core.setFetch((u, i) => fetch(u, i)) }
})

test('mes mods : versions de Minecraft demandées', () => {
  const ok = (r, v) => core.accepts([].concat(r), v)
  for (const [r, yes, no] of [['~1.21.11', '1.21.11', '1.22'], ['~1.21', '1.21.4', '1.22'], ['>=1.21 <1.21.5', '1.21.4', '1.21.5'], ['>= 1.21', '1.22', '1.20.6'], ['1.21.x', '1.21.4', '1.20'], ['1.21.1', '1.21.1', '1.21.2'], ['^1.20', '1.21', '2.0'], ['>=1.21.11-', '1.21.11', '1.21.10'],
    ['[1.21.1,1.22)', '1.21.11', '1.22'], ['[1.20.1]', '1.20.1', '1.20.2'], ['(,1.20]', '1.20', '1.20.1'], ['[1.20.1,)', '1.21', '1.20'], ['[1.19,1.20),[1.21,1.22)', '1.21.1', '1.20.1']]) { assert.ok(ok(r, yes), `${r} ${yes}`); assert.ok(!ok(r, no), `${r} ${no}`) }
  assert.ok(ok('*', '1.8') && ok([], '1.8') && ok('1.20', '26w01a') && ok(['1.20', '1.21'], '1.21'))
  assert.deepEqual([['~1.21.11'], ['>=1.21 <1.22'], ['[1.21.1,1.22)'], ['[1.20.1]'], ['*'], ['1.20', '1.21']].map(core.describe), ['1.21.11', '1.21+ <1.22', '1.21.1+ < 1.22', '1.20.1', '', '1.20, 1.21'])
  assert.deepEqual(['1.10.0', '1.9.0', '1.9.0-beta.10+x', '1.9.0-beta.2'].sort((a, b) => core.compareNumbers(b, a)), ['1.10.0', '1.9.0', '1.9.0-beta.10+x', '1.9.0-beta.2'])
})

test('jouer en Rust : commander Horizon sans toucher aux mondes', { skip: process.platform === 'win32' && 'le faux Horizon est un script' }, async () => {
  const root = await temp(), home = await temp(), h = await temp(), game = await temp(), exe = join(home, '.local', 'bin', 'horizon-launcher')
  const rust = new core.Rust(root, home), say = [], play = o => rust.play({ id: 'a', name: 'Survie', gameDir: game, step: l => say.push(l), ...o })
  assert.equal(await rust.find(), null); await assert.rejects(play({}), /pas installé/)
  await mkdir(dirname(exe), { recursive: true })
  await writeFile(exe, await readFile(new URL('./horizon.cjs', import.meta.url), 'utf8').then(s => s.replace('DOSSIER', h)), { mode: 0o755 })
  const calls = async () => (await readFile(join(h, 'appels'), 'utf8')).trim().split('\n').map(l => JSON.parse(l).join(' ')), end = p => new Promise(ok => p.once('close', ok))
  await writeFile(join(h, 'sans-compte'), ''); assert.equal(await rust.account(), null); await assert.rejects(play({}), /Connecte-toi/); await rm(join(h, 'sans-compte')); assert.equal(await rust.account(), 'Steve')
  await mkdir(join(game, 'saves', 'Île'), { recursive: true }); await writeFile(join(game, 'saves', 'Île', 'level.dat'), 'un'); await writeFile(join(game, 'saves', 'Île', 'session.lock'), 'x')
  // Première fois : instance, copie, téléchargement, préparation, jeu.
  let p = await play({ world: 'Île' }); assert.equal(await end(p), 0)
  const list = await calls()
  assert.deepEqual(list.slice(-4), ['--json install latest --download-only', 'prepare --download --version=v1', 'play --instance=h1 --world=Île', 'joué']); assert.ok(list.includes('instance create -- Survie (Basalt)'))
  const there = join(h, 'h1', 'saves'); assert.deepEqual((await readdir(join(there, 'Île'))).sort(), ['joué', 'level.dat']); assert.deepEqual((await readdir(join(game, 'saves', 'Île'))).sort(), ['level.dat', 'session.lock'])
  assert.deepEqual(await rust.copies('a'), ['Île']); assert.deepEqual(await rust.copies('b'), [])
  // Ensuite : la copie jouée continue, rien n'est refait.
  await writeFile(join(game, 'saves', 'Île', 'level.dat'), 'deux'); const n = (await calls()).length
  await end(await play({ world: 'Île' })); const next = (await calls()).slice(n)
  assert.ok(!next.some(c => /create|install latest|prepare/.test(c)), next.join()); assert.equal(await readFile(join(there, 'Île', 'level.dat'), 'utf8'), 'un')
  // Copie neuve : l'ancienne reste.
  await end(await play({ world: 'Île', fresh: true })); assert.deepEqual([await readFile(join(there, 'Île', 'level.dat'), 'utf8'), await readFile(join(there, 'Île (2)', 'level.dat'), 'utf8')], ['un', 'deux'])
  await assert.rejects(play({ world: '../../x' }))
  // Arrêter pendant le téléchargement, puis pendant le jeu.
  await rm(join(h, 'pret')); await writeFile(join(h, 'lent'), ''); const c = new AbortController(); setTimeout(() => c.abort(), 900)
  await assert.rejects(core.cancellable(c.signal, () => play({})), core.Cancelled); await rm(join(h, 'lent'))
  await writeFile(join(h, 'pret'), ''); await writeFile(join(h, 'reste'), ''); p = await play({}); setTimeout(() => core.killTree(p), 600); await end(p); assert.ok((await calls()).includes('enregistré'))
  await writeFile(join(h, 'panne'), ''); await assert.rejects(rust.account(), /Horizon a répondu : pas de réseau/)
  await assert.rejects(rust.choose(join(game, 'virus')), /pas l'application/)
})

test('ajouter des mods .hmod : rangés, allumés, compilés avec accord', { skip: process.platform === 'win32' && 'le faux Horizon est un script' }, async () => {
  const root = await temp(), home = await temp(), h = await temp(), d = await temp(), exe = join(home, '.local', 'bin', 'horizon-launcher')
  await mkdir(dirname(exe), { recursive: true }); await writeFile(exe, await readFile(new URL('./horizon.cjs', import.meta.url), 'utf8').then(s => s.replace('DOSSIER', h)), { mode: 0o755 }); await writeFile(join(h, 'pret'), '')
  const hmod = async (file, toml, extra = []) => { await core.writeZip(join(d, file), [...toml ? [{ name: 'horizon-mod.toml', data: Buffer.from(toml) }] : [], ...extra]); return join(d, file) }
  const native = (id, v) => `# essai\nid = "${id}"\nname = "PvP \u00e9"\nversion = "${v}"\n\n[native]\ngame = "26.4.1"\nid = "piege"\n`
  const a1 = await hmod('a1.hmod', native('pvp', '0.1.0')), a2 = await hmod('a2.hmod', native('pvp', '0.2.0')), data = await hmod('b.hmod', 'id = "blocs"\nname = "Blocs"\nversion = "1"\n')
  assert.deepEqual(await core.readHmod(a1), { id: 'pvp', name: 'PvP \u00e9', version: '0.1.0', description: '', native: true }); assert.equal((await core.readHmod(data)).native, false)
  for (const f of [await hmod('x.hmod', ''), await hmod('y.hmod', 'id = "../../x"\n'), await hmod('z.hmod', '[native]\nid = "pvp"\n'), exe]) await assert.rejects(core.readHmod(f), /n'est pas un mod pour Horizon/)
  const rust = new core.Rust(root, home), add = path => rust.addFile({ id: 'a', name: 'Survie', path }), list = async () => (await rust.files('a')).map(m => `${m.id} ${m.version}`), say = []
  const play = async () => { say.length = 0; const p = await rust.play({ id: 'a', name: 'Survie', gameDir: h, step: l => say.push(l) }); await new Promise(ok => p.once('close', ok)) }
  const builds = async () => (await readFile(join(h, 'appels'), 'utf8')).split('\n').filter(l => l.startsWith('["native-build"')), on = () => readFile(join(h, 'h1', 'horizon-mods.txt'), 'utf8')
  await add(data); await play(); assert.equal((await builds()).length, 0, 'rien à compiler')
  await writeFile(join(h, 'h1', 'horizon-mods.txt'), 'key.pvp.open:key.keyboard.h\nmod.pvp:false\nmod.autre:true\nmod.blocs:true\n')
  await add(a1); assert.deepEqual(await list(), ['blocs 1', 'pvp 0.1.0']); assert.equal(await on(), 'key.pvp.open:key.keyboard.h\nmod.autre:true\nmod.blocs:true\nmod.pvp:true\n')
  assert.ok((await readdir(join(h, 'h1', 'horizon-native-mods'))).includes('pvp.hmod')); assert.deepEqual(await readdir(join(h, 'h1', 'horizon-mods')), ['blocs.hmod'])
  await play(); assert.ok(say.includes('Compilation de tes mods Rust')); assert.deepEqual(await builds(), ['["native-build","--instance=h1","--back-up-worlds","--trust-native-code"]'])
  await play(); assert.equal((await builds()).length, 1, 'pas refait pour rien')
  // Nouvelle version, sous la même identité, même si l'ancienne avait été posée à la main sous un autre nom.
  await cp(a1, join(h, 'h1', 'horizon-mods', 'vieux.hmod')); await add(a2); assert.deepEqual(await list(), ['blocs 1', 'pvp 0.2.0']); assert.deepEqual(await readdir(join(h, 'h1', 'horizon-mods')), ['blocs.hmod'])
  await writeFile(join(h, 'casse'), ''); await assert.rejects(play(), /n'ont pas pu être compilés.*E0425/); await rm(join(h, 'casse')); await play(); assert.equal((await builds()).length, 3)
  // Horizon est passé à une autre version : il faut recompiler.
  await writeFile(join(h, 'h1', 'version'), 'v2'); await play(); assert.equal((await builds()).length, 4)
  // Changé ou ajouté en dehors de Basalt : pas d'accord donné à la place du joueur.
  await cp(a1, join(h, 'h1', 'horizon-native-mods', 'pvp.hmod')); await assert.rejects(play(), /Ouvre Horizon pour donner ton accord/); assert.ok(!(await builds()).at(-1).includes('trust'))
  await add(a2); await cp(await hmod('c.hmod', native('autre', '1')), join(h, 'h1', 'horizon-native-mods', 'c.hmod')); await assert.rejects(play(), /Ouvre Horizon/); assert.ok(!(await builds()).at(-1).includes('trust'))
  await rust.removeFile('a', 'pvp'); await rust.removeFile('a', 'inconnu'); assert.deepEqual(await list(), ['blocs 1']); assert.equal(await on(), 'key.pvp.open:key.keyboard.h\nmod.autre:true\nmod.blocs:true\n'); assert.deepEqual(await readdir(join(h, 'h1', 'horizon-native-mods')), ['c.hmod'])
  await play()
})

test('publier un mod sur Modrinth', async () => {
  const d = await temp(), path = join(d, 'mod.jar'), data = Buffer.from([0, 255, 13, 10, 200, 7]); await writeFile(path, data)
  const sha1 = b => createHash('sha1').update(b).digest('hex'), posts = [], asked = []
  let there = [], answer = () => Response.json({ id: 'VVVV' })
  const page = { id: 'AABBCCDD', slug: 'mon-mod', title: 'Mon Mod', status: 'approved', project_type: 'mod', icon_url: null }
  core.setFetch(async (u, i = {}) => {
    const url = new URL(u), h = new Headers(i.headers); assert.equal(url.origin, 'https://api.modrinth.com'); asked.push([i.method ?? 'GET', url.pathname])
    if (url.pathname === '/v2/tag/game_version') { assert.equal(h.get('authorization'), null); return Response.json([{ version: '1.21.11', version_type: 'release', date: '2025' }, { version: '26w1a', version_type: 'snapshot', date: '2027' }, { version: '26.4.1', version_type: 'release', date: '2026' }]) }
    if (h.get('authorization') !== 'mrp_bonne') return Response.json({ error: 'invalid_credentials', description: 'x' }, { status: 401 })
    assert.equal(i.redirect, 'error')
    if (url.pathname === '/v2/project') assert.equal(i.method, 'POST')
    if (i.method === 'POST') { posts.push(await new Response(i.body, { headers: { 'content-type': h.get('content-type') } }).formData()); return answer() }
    return Response.json({ '/v2/user': { id: 'U1', username: 'steve' }, '/v2/user/U1/projects': [page, { ...page, id: 'P', project_type: 'modpack' }], '/v2/project/AABBCCDD': page, '/v2/project/AABBCCDD/version': there }[url.pathname])
  })
  try {
    await assert.rejects(core.checkModrinthKey('gho_x'), /commence par/); await assert.rejects(core.checkModrinthKey('mrp_fausse'), /refuse ta clé/); await core.checkModrinthKey('mrp_bonne')
    assert.deepEqual(await core.publishInfo('mrp_bonne'), { name: 'steve', pages: [{ id: 'AABBCCDD', slug: 'mon-mod', title: 'Mon Mod', icon: undefined, status: 'approved' }], releases: ['26.4.1', '1.21.11'] })
    const send = o => core.publishVersion('mrp_bonne', { jar: path, file: 'mod é.jar', title: 'Mon Mod', number: '1.0.0 beta/2', loaders: ['fabric'], needs: ['P7dR8mSH'], side: 'client', page: 'AABBCCDD', changelog: 'Un\nDeux', channel: 'beta', minecraft: ['1.21.11'], ...o })
    const r = await send({}); assert.equal(r.url, 'https://modrinth.com/mod/mon-mod/version/VVVV'); assert.equal(r.page.id, 'AABBCCDD')
    assert.deepEqual([...posts[0].keys()], ['data', 'mod'], 'la fiche passe avant le fichier')
    assert.deepEqual(JSON.parse(posts[0].get('data')), { project_id: 'AABBCCDD', name: 'Mon Mod 1.0.0-beta-2', version_number: '1.0.0-beta-2', changelog: 'Un\nDeux', version_type: 'beta', loaders: ['fabric'], game_versions: ['1.21.11'], featured: false, dependencies: [{ project_id: 'P7dR8mSH', dependency_type: 'required' }], file_parts: ['mod'], primary_file: 'mod', environment: 'client_only' })
    assert.equal(posts[0].get('mod').name, 'mod é.jar'); assert.deepEqual(Buffer.from(await posts[0].get('mod').arrayBuffer()), data)
    await send({ title: 'x'.repeat(200), number: '9'.repeat(80) }); const long = JSON.parse(posts[1].get('data')); assert.ok(long.name.length <= 64 && long.version_number.length <= 32)
    // Déjà publié, ou même numéro au même endroit.
    there = [{ version_number: '0.9', loaders: ['forge'], game_versions: ['1.20.1'], files: [{ hashes: { sha1: sha1(data) } }] }]; await assert.rejects(send({}), /Ce fichier est déjà/)
    there = [{ version_number: '1.0.0-beta-2', loaders: ['fabric'], game_versions: ['1.21.11'], files: [{ hashes: { sha1: 'autre' } }] }]; await assert.rejects(send({}), /est déjà sur la page/); assert.equal(posts.length, 2)
    await send({ minecraft: ['26.4.1'] }); assert.ok(!('environment' in JSON.parse(posts[2].get('data'))), 'la page garde son réglage')
    await assert.rejects(send({ minecraft: [] }), /au moins une version/); await assert.rejects(send({ page: '../user' }), /Choisis la page/); assert.equal(posts.length, 3)
    // Un échec ne renvoie jamais le fichier une deuxième fois.
    there = []; answer = () => Response.json({ error: 'invalid_input', description: 'Duplicate files are not allowed' }, { status: 400 }); await assert.rejects(send({}), /Modrinth a refusé : Duplicate files/); assert.equal(posts.length, 4)
    answer = () => new Response('oups', { status: 502 }); await assert.rejects(send({}), /502/); assert.equal(posts.length, 5)
    // Une page toute neuve, en brouillon, avec son icône.
    answer = () => Response.json({ ...page, id: 'NNNN', status: 'draft' }); const make = (o, icon) => core.createPage('mrp_bonne', { title: ' Mon Mod ', slug: 'mon-mod', summary: 'Un\u00e9 phrase', body: 'Texte', categories: ['social', 'utility', 'food', 'magic'], license: 'MIT', side: 'client', ...o }, icon)
    assert.deepEqual(await make({}, data), { id: 'NNNN', slug: 'mon-mod', title: 'Mon Mod', icon: undefined, status: 'draft' }); assert.deepEqual(asked.at(-1), ['POST', '/v2/project']); assert.deepEqual([...posts[5].keys()], ['data', 'icon'])
    assert.deepEqual(JSON.parse(posts[5].get('data')), { project_type: 'mod', title: 'Mon Mod', slug: 'mon-mod', description: 'Un\u00e9 phrase', body: 'Texte', categories: ['social', 'utility', 'food'], license_id: 'MIT', client_side: 'required', server_side: 'unsupported', initial_versions: [], is_draft: true })
    await make({ side: 'both' }, Buffer.alloc(300_000)); assert.deepEqual([...posts[6].keys()], ['data'], 'icône trop lourde laissée de côté'); assert.equal(JSON.parse(posts[6].get('data')).server_side, 'required')
    for (const [o, e] of [[{ title: 'ab' }, /entre 3 et 64/], [{ slug: 'é à' }, /L'adresse/], [{ slug: 'a/../b' }, /L'adresse/], [{ summary: '  ' }, /une phrase/]]) await assert.rejects(make(o), e); assert.equal(posts.length, 7)
    answer = () => Response.json({ error: 'invalid_input', description: 'Slug is already taken!' }, { status: 400 }); await assert.rejects(make({}), /déjà prise/)
  } finally { core.setFetch((u, i) => fetch(u, i)) }
})

test('convertir des mods Java pour Horizon', { skip: process.platform === 'win32' && 'le faux Horizon est un script' }, async () => {
  const root = await temp(), home = await temp(), h = await temp(), exe = join(home, '.local', 'bin', 'horizon-launcher')
  await mkdir(dirname(exe), { recursive: true }); await writeFile(exe, await readFile(new URL('./horizon.cjs', import.meta.url), 'utf8').then(s => s.replace('DOSSIER', h)), { mode: 0o755 })
  const rust = new core.Rust(root, home), mod = (projectId, o = {}) => ({ kind: 'mod', enabled: true, title: projectId ?? 'perso', file: 'x.jar', projectId, ...o }), at = [], look = () => rust.mods('a', [mod('blocs'), mod('code'), mod('monde'), mod(undefined), mod('inconnu'), mod('--aide me'), mod('eteint', { enabled: false }), mod('t', { kind: 'resourcepack' })], (d, n) => at.push([d, n]))
  const short = l => l.map(m => [m.title, m.verdict, m.blocks, m.items, m.have])
  assert.deepEqual(short(await look()), [['monde', 'works', 0, 0, false], ['blocs', 'partly', 12, 1, false], ['perso', 'unknown', 0, 0, false], ['inconnu', 'unknown', 0, 0, false], ['--aide me', 'unknown', 0, 0, false], ['code', 'no', 0, 0, false]]); assert.deepEqual(at.at(-1), [6, 6])
  assert.ok(!(await readFile(join(h, 'appels'), 'utf8')).includes('create'), 'regarder ne crée rien')
  const convert = mods => rust.convert({ id: 'a', name: 'Survie', mods: mods.map(p => ({ projectId: p, title: p })), step: () => {}, progress: () => {} })
  assert.deepEqual(await convert(['blocs', 'code', 'monde']), ['code']); assert.deepEqual((await look()).filter(m => m.have).map(m => m.title), ['monde', 'blocs'])
  // Le jeu s'ouvre ensuite dans cette même instance.
  const p = await rust.play({ id: 'a', name: 'Survie', gameDir: h, step: () => {} }); await new Promise(ok => p.once('close', ok)); assert.ok((await readFile(join(h, 'appels'), 'utf8')).includes('"--instance=h1"]'))
})

test('installer Horizon : seulement ce que ses auteurs ont signé', { skip: process.platform !== 'linux' && 'les essais sur Mac et Windows prennent le vrai' }, async () => {
  const { generateKeyPairSync, sign, createHash } = await import('node:crypto'), { execFileSync } = await import('node:child_process')
  const pair = () => { const k = generateKeyPairSync('ed25519'); return { pub: k.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'), sign: b => sign(null, b, k.privateKey).toString('base64') } }, sha = b => createHash('sha256').update(b).digest('hex')
  const root = pair(), root2 = pair(), rel = pair(), lau = pair(), thief = pair(), dir = await temp(), name = 'horizon-launcher-linux-x86_64.tar.gz'
  await writeFile(join(dir, 'horizon-launcher'), '#!/bin/sh\necho vrai'); execFileSync('tar', ['-czf', join(dir, 'a.tgz'), '-C', dir, 'horizon-launcher']); const archive = await readFile(join(dir, 'a.tgz'))
  const pack = (kind, body, ...by) => { const p = Buffer.from(JSON.stringify({ format: 2, role: kind, ...body })); return Buffer.from(JSON.stringify({ payload: p.toString('base64'), signatures: by.map(k => k.sign(Buffer.concat([Buffer.from(`horizon dist v2 ${kind}\n`), p]))) })) }
  const roles = (epoch, r, o = {}) => ({ epoch, seq: epoch, root: { keys: [r.pub], threshold: 1 }, releases: [rel.pub], launcher: [lau.pub], floors: { releases: 10 }, ...o })
  const site = (o = {}) => {
    const sums = Buffer.from(`${sha(archive)}  ${name}\n`), tag = t => ({ tag: t, title: t, sums: sha(sums), files: [{ name, sha256: sha(archive), size: archive.length }] })
    return { 'dist/roles-1.json': pack('roles', roles(1, root), root), 'dist/roles-2.json': pack('roles', roles(2, root2), root, root2), 'dist/releases.json': pack('releases', { epoch: 2, seq: 11, tags: [tag('launcher@0.2.9'), tag('launcher@0.2.10'), { ...tag('launcher@0.3.0'), files: [] }, tag('v9.0.0')] }, rel), 'launcher@0.2.10/SHA256SUMS': sums, 'launcher@0.2.10/SHA256SUMS.sig': Buffer.from(lau.sign(Buffer.concat([Buffer.from('horizon release launcher@0.2.10\n'), sums])) + '\n'), [`launcher@0.2.10/${name}`]: archive, ...o }
  }
  let files = site(); const asked = []
  core.setFetch(async url => { const f = url.replace('https://dl.playhorizon.dev/', ''); asked.push(f); return files[f] ? new Response(files[f]) : new Response('', { status: 404 }) })
  const by = { keys: [root.pub], threshold: 1 }, install = home => core.installHorizon(() => () => {}, by, home), home = await temp()
  try {
    await install(home); assert.equal(execFileSync(join(home, '.local', 'bin', 'horizon-launcher')).toString(), 'vrai\n'); assert.equal(asked.at(-1), `launcher@0.2.10/${name}`)
    await assert.rejects(install(home), /déjà un élément/)
    const list = (epoch, seq, k) => pack('releases', { epoch, seq, tags: JSON.parse(Buffer.from(JSON.parse(site()['dist/releases.json']).payload, 'base64')).tags }, k), bad = {
      'liste volée': { 'dist/releases.json': list(2, 11, thief) }, 'liste trop vieille': { 'dist/releases.json': list(2, 9, rel) }, 'ancienne époque': { 'dist/releases.json': list(1, 11, rel) },
      'clés volées': { 'dist/roles-2.json': pack('roles', roles(2, thief), thief) }, 'nouvelle racine absente': { 'dist/roles-2.json': pack('roles', roles(2, root2), root) }, 'sans rôles': { 'dist/roles-1.json': undefined },
      'sommes signées par un autre': { 'launcher@0.2.10/SHA256SUMS.sig': Buffer.from(thief.sign(Buffer.from('x'))) }, 'sommes changées': { 'launcher@0.2.10/SHA256SUMS': Buffer.from(`${'0'.repeat(64)}  ${name}\n`) },
    }
    for (const [why, o] of Object.entries(bad)) { files = site(o); const h = await temp(); asked.length = 0; await assert.rejects(install(h), /signature/, why); assert.ok(!asked.some(f => f.endsWith('.gz')), why); assert.deepEqual(await readdir(h), [], why) }
    files = site({ [`launcher@0.2.10/${name}`]: Buffer.from('virus') }); const h = await temp(); await assert.rejects(install(h), /corrompu/); assert.deepEqual(await readdir(h), [])
  } finally { core.setFetch(fetch) }
})

test('arrêter un lancement : téléchargements, file d’attente et sauvegarde', { timeout: 20_000 }, async () => {
  const dir = await temp(), web = createHttp((q, r) => { if (q.url === '/vite') return r.end('ok'); r.writeHead(200); r.write('début') })
  await new Promise(ok => web.listen(0, '127.0.0.1', ok))
  const at = `http://127.0.0.1:${web.address().port}`, soon = (fn, ms = 200) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); const t = Date.now(); return assert.rejects(core.cancellable(c.signal, fn), core.Cancelled).then(() => assert.ok(Date.now() - t < 3000)) }
  try {
    await soon(() => core.downloadAll([{ url: `${at}/vite`, path: join(dir, 'fini') }, ...Array.from({ length: 30 }, (_, n) => ({ url: `${at}/${n}`, path: join(dir, 'f', String(n)) }))]))
    await new Promise(ok => setTimeout(ok, 200))
    // Ce qui est fini reste, et aucun morceau ne traîne.
    assert.equal(await readFile(join(dir, 'fini'), 'utf8'), 'ok'); assert.deepEqual(await readdir(join(dir, 'f')), [])
    await soon(() => core.getJson(`${at}/x`))
    // Une copie locale ne sert pas à continuer malgré l'arrêt.
    await writeFile(join(dir, 'c.json'), '1'); await soon(() => core.cachedJson(`${at}/x`, join(dir, 'c.json')))
    // Dans la file, on n'attend pas son tour, et celui qui est devant n'est pas dérangé.
    let free, ran = false; const first = core.lock('k', () => new Promise(ok => { free = ok }))
    await soon(() => core.lock('k', async () => { ran = true })); free('bien'); assert.equal(await first, 'bien')
    assert.equal(await core.lock('k', async () => 'suite'), 'suite'); assert.equal(ran, false)
    // Hors du lancement arrêté, rien n'est touché.
    assert.equal(await core.getText(`${at}/vite`), 'ok')
  } finally { web.closeAllConnections(); web.close() }
})

test('changer d’ordinateur : tout exporter puis tout importer', async () => {
  const from = await temp(), to = await temp(), A = new core.Instances(from), B = new core.Instances(to), out = join(await temp(), 'clé', 'Basalt.zip')
  const put = async (root, rel, data) => { const p = join(root, rel); await mkdir(dirname(p), { recursive: true }); await writeFile(p, data) }, read = (root, rel) => readFile(join(root, rel), 'utf8').catch(() => null)
  const a = await A.create({ name: 'Survie', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 9000 }), b = await A.create({ name: 'Test', mcVersion: '1.20.1', loader: 'vanilla', memoryMb: 2048 })
  const h = await A.create({ name: 'Serveur', mcVersion: '1.21.11', loader: 'paper', memoryMb: 2048, host: { port: 25565, world: 'world', internet: false, instanceId: a.id } })
  await A.update(a.id, i => { Object.assign(i, { icon: `basalt://app/icon/${a.id}?v=1`, favorite: true, history: [], share: { id: 's', file: '/Users/moi/x.basalt' }, official: { since: 1, seen: {} } }) })
  const g = `instances/${a.id}`
  for (const [f, d] of [['minecraft/saves/Île/level.dat', 'monde'], ['minecraft/saves/Île/session.lock', 'x'], ['minecraft/mods/m.jar', 'mod'], [process.platform === 'win32' ? 'minecraft/config/a_b_.json' : 'minecraft/config/a:b?.json', '{}'], ['minecraft/logs/latest.log', 'x'], ['thumbs/t.jpg', 'x'], ['backups/Île 1.zip', 'sauvegarde']]) await put(from, `${g}/${f}`, d)
  await put(from, `hosted/${h.id}/minecraft/basalt.pid`, '12')
  await put(from, 'account.bin', 'secret'); await put(from, 'github.bin', 'secret')
  await put(from, 'projects/0123456789ab/project.json', '{}'); await put(from, 'skins/skins.json', JSON.stringify([{ id: 'aaaaaaaaaaaa', name: 'Moi' }])); await put(from, 'skins/aaaaaaaaaaaa.png', 'png')
  await put(from, 'lists.json', JSON.stringify([{ id: 'l1', name: 'Base', items: [] }])); await put(from, 'settings.json', JSON.stringify({ look: 'orgues', backupDir: '/Volumes/X', seen: '1.0.0' }))
  await put(from, 'sessions.json', JSON.stringify({ runs: { k: { id: a.id, name: 'Survie', start: 1, seconds: 60 }, z: { id: 'partie', start: 1, seconds: 60 } }, read: {} }))
  const all = await core.transferable(from, A)
  assert.deepEqual(all.map(i => i.kind).sort(), ['host', 'instance', 'instance', 'prefs', 'projects', 'skins']); assert.equal(all.find(i => i.id === a.id).backups, 10)
  let last; const save = (ids, backups, path = out) => core.exportAll({ root: from, instances: A, ids, backups, out: path, version: '1', platform: 'darwin', progress: (d, t) => { last = [d, t] } })
  await assert.rejects(save([], true), /au moins une/)
  await save(all.map(i => i.id), true)
  assert.ok(last[0] <= last[1])
  const names = []; await core.readZip(out, n => { names.push(n); return null })
  assert.ok(!names.some(n => /session\.lock|basalt\.pid|logs|thumbs|\.bin$/.test(n)), names.join())
  // Nom interdit par Windows, mémoire trop grande, fichier partagé d'un autre ordinateur : tout est adapté.
  const load = (ids, windows = true, path = out) => core.importAll({ root: to, instances: B, path, ids, backups: true, windows, memoryMb: 4096, progress: () => {} })
  const card = await core.peekTransfer(out, to)
  assert.deepEqual([card.platform, card.items.length, card.items.some(i => i.here)], ['darwin', 6, false])
  const r = await load(card.items.map(i => i.id))
  assert.deepEqual([r.count, r.settings], [3, { look: 'orgues' }])
  const got = await B.get(a.id)
  assert.deepEqual([got.name, got.memoryMb, got.favorite, got.share, got.official, got.history, got.icon], ['Survie', 4096, true, undefined, undefined, undefined, `basalt://app/icon/${a.id}?v=1`])
  assert.deepEqual([await read(to, `${g}/minecraft/saves/Île/level.dat`), await read(to, `${g}/minecraft/config/a_b_.json`), await read(to, `${g}/backups/Île 1.zip`), await read(to, 'account.bin')], ['monde', '{}', 'sauvegarde', null])
  assert.deepEqual([(await B.hosts())[0].host.instanceId, await read(to, 'skins/aaaaaaaaaaaa.png'), JSON.parse(await read(to, 'lists.json')).length, Object.keys(JSON.parse(await read(to, 'sessions.json')).runs)], [a.id, 'png', 1, ['k']])
  // Une deuxième fois : rien n'est remplacé, et les réglages restent ceux d'ici.
  await put(to, `${g}/minecraft/saves/Île/level.dat`, 'plus récent')
  assert.ok((await core.peekTransfer(out, to)).items.find(i => i.id === a.id).here)
  const again = await load([a.id, h.id, 'skins', 'prefs']), copy = (await B.list()).find(i => i.name === 'Survie (importée)')
  assert.deepEqual([again.count, again.settings, await read(to, `${g}/minecraft/saves/Île/level.dat`), await read(to, `instances/${copy.id}/minecraft/saves/Île/level.dat`), copy.icon], [2, undefined, 'plus récent', 'monde', `basalt://app/icon/${copy.id}?v=1`])
  assert.ok((await B.hosts()).some(x => x.host.instanceId === copy.id))
  assert.deepEqual([JSON.parse(await read(to, 'lists.json')).length, JSON.parse(await read(to, 'skins/skins.json')).length, (await readdir(join(to, 'tmp'))).length], [1, 1, 0])
  // Sans les sauvegardes, puis un fichier abîmé ou étranger : rien n'arrive à moitié.
  const small = join(dirname(out), 'petit.zip'); await save([a.id], false, small)
  assert.equal((await core.peekTransfer(small, to)).items[0].backups, 0)
  const bytes = await readFile(small), at = bytes.indexOf('monde'); bytes[at] ^= 1; await writeFile(small, bytes)
  const before = (await B.list()).length
  await assert.rejects(load([a.id], true, small), /abîmé/); assert.equal((await B.list()).length, before)
  await writeFile(small, bytes.subarray(0, 200)); await assert.rejects(core.peekTransfer(small, to), /pas un export/)
  await core.writeZip(small, [{ name: 'x', data: Buffer.from('x') }]); await assert.rejects(core.peekTransfer(small, to), /pas un export/)
})

test('mes mods : suivre un dépôt GitHub', async () => {
  for (const [raw, out] of [['https://github.com/nom/mon-mod', 'nom/mon-mod'], ['github.com/nom/mon.mod.git', 'nom/mon.mod'], ['nom/mod', 'nom/mod'], ['https://github.com/nom/mod/tree/main/dist?x#y', 'nom/mod'], ['git@github.com:nom/mod.git', 'nom/mod'],
    ['https://gitlab.com/nom/mod', null], ['mod', null], ['nom/..', null], ['https://github.com.pirate.fr/nom/mod', null]]) assert.equal(core.parseRepo(raw), out, raw)
  const root = await temp(), s = new core.Instances(root), p = new core.Projects(root, s, b => b)
  const jar = async (version, id = 'monmod') => { const f = join(root, 'src', `${id}${version}.jar`); await core.writeZip(f, [{ name: 'fabric.mod.json', data: Buffer.from(JSON.stringify({ id, name: 'Mon Mod', version, depends: { minecraft: '1.21.11' } })) }]); return readFile(f) }
  const blobs = { a: await jar('1.9.0'), b: await jar('1.10.0'), c: await jar('2.0.0', 'autre'), d: Buffer.from('pas un mod') }
  let tree = [['dist/mod-1.9.0.jar', 'a'], ['telechargement/mod-1.10.0.jar', 'b'], ['publication/mod-1.10.0.jar', 'b'], ['gradle/wrapper/gradle-wrapper.jar', 'x'], ['libs/autre.jar', 'x'], ['dist/mod-1.9.0-sources.jar', 'x'], ['dist/autre-0.1.0.jar', 'c'], ['dist/casse-0.0.1.jar', 'd']], releases = []
  const asked = []
  core.setFetch(async (url, init) => {
    const u = new URL(url), h = new Headers(init.headers); asked.push([u.pathname, h.get('authorization')])
    if (h.get('authorization') !== 'Bearer clé') return new Response('', { status: 404 })
    if (u.pathname.endsWith('/releases')) return Response.json(releases)
    if (u.pathname.includes('/git/trees/')) return Response.json({ tree: tree.map(([path, sha]) => ({ path, sha, type: 'blob', size: blobs[sha]?.length ?? 1 })) })
    return new Response(blobs[u.pathname.split('/').pop()])
  })
  try {
    await assert.rejects(p.link('nom/mod'), /introuvable ou privé/)
    await assert.rejects(p.link('bof', undefined, 'clé'), /adresse du dépôt/)
    const { id, added } = await p.link('https://github.com/nom/mod', undefined, 'clé')
    const now = async () => { const x = await p.get(id); return [x.name, x.github.repo, x.versions.map(v => v.number)] }
    assert.deepEqual([added, await now()], [2, ['Mon Mod', 'nom/mod', ['1.10.0', '1.9.0']]])
    // Rien de neuf : rien n'est retéléchargé, et une version retirée par le joueur ne revient pas.
    await p.removeVersion(id, (await p.get(id)).versions[1].id)
    asked.length = 0
    assert.equal(await p.follow(id, 'clé'), 0)
    assert.deepEqual([asked.length, (await now())[2]], [2, ['1.10.0']])
    blobs.e = await jar('1.11.0'); tree = [...tree, ['dist/mod-1.11.0.jar', 'e']]
    const inst = await s.create({ name: 'Essai', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 })
    await p.install(inst.id, id)
    assert.equal(await p.follow(id, 'clé'), 1)
    assert.equal((await p.checkUpdates(inst.id))[0].to, '1.11.0')
    await p.update(id, { auto: true })
    await assert.rejects(p.follow(id, ''), /introuvable/)
    let g = (await p.get(id)).github
    assert.ok(g.auto && /introuvable/.test(g.problem))
    // Des versions publiées passent devant les dossiers.
    blobs[7] = await jar('3.0.0'); releases = [{ draft: false, assets: [{ id: 7, name: 'mod-3.0.0.jar', size: blobs[7].length, browser_download_url: 'https://github.com/x', updated_at: '2026-01-01T00:00:00Z' }] }]
    assert.equal(await p.follow(id, 'clé'), 1)
    g = (await p.get(id)).github
    assert.deepEqual([(await now())[2][0], g.problem], ['3.0.0', undefined])
    // Un dépôt sans mod ne laisse pas de projet vide.
    releases = []; tree = [['dist/casse.jar', 'd']]
    await assert.rejects(p.link('nom/vide', undefined, 'clé'), /aucun mod/)
    assert.equal((await p.list()).length, 1)
  } finally { core.setFetch(fetch) }
})

test('mes mods : partager un projet et le recevoir', async () => {
  const mk = async () => { const root = await temp(); return { root, p: new core.Projects(root, new core.Instances(root), b => b) } }, a = await mk(), b = await mk()
  let k = 0
  const jar = async (version, id = 'monmod', extra = '') => { const f = join(a.root, 'src', String(k++), 'monmod.jar'); await core.writeZip(f, [{ name: 'fabric.mod.json', data: Buffer.from(JSON.stringify({ id, name: 'Brut', version, icon: 'i.png', depends: { minecraft: '1.21.11' } })) }, { name: 'i.png', data: Buffer.from('PNG' + extra) }]); return f }
  const { id } = await a.p.add([await jar('1.0.0'), await jar('1.1.0')]), out = join(a.root, 'x.basalt')
  await a.p.update(id, { name: 'Mon Mod', description: 'Salut' })
  const v = (await a.p.get(id)).versions
  await a.p.share(id, [v[1].id], out)
  const r = await b.p.receive(out); let got = await b.p.get(r.id)
  assert.deepEqual([r.added, got.name, got.description, got.modId, !!got.icon, got.versions.map(x => x.number), got.versions[0].file], [1, 'Mon Mod', 'Salut', 'monmod', true, ['1.0.0'], 'monmod.jar'])
  assert.deepEqual(await readFile(b.p.jar(r.id, v[1].id)), await readFile(a.p.jar(id, v[1].id)))
  // La suite rejoint le même projet, et ne touche pas au nom choisi par l'autre joueur.
  await b.p.update(r.id, { name: 'Renommé' })
  await a.p.share(id, v.map(x => x.id), out)
  assert.deepEqual(await b.p.receive(out), { id: r.id, added: 1 })
  assert.deepEqual(await b.p.receive(out), { id: r.id, added: 0 })
  got = await b.p.get(r.id)
  assert.deepEqual([got.name, got.versions.map(x => x.number)], ['Renommé', ['1.1.0', '1.0.0']])
  // Une compilation plus récente chez l'autre joueur n'est pas écrasée.
  await new Promise(ok => setTimeout(ok, 5))
  await b.p.add([await jar('1.1.0', 'monmod', '2')], r.id)
  const newest = (await b.p.get(r.id)).versions[0].id
  assert.equal((await b.p.receive(out)).added, 0); assert.equal((await b.p.get(r.id)).versions[0].id, newest)
  // Fichiers refusés, sans rien laisser derrière.
  const bad = async (card, files) => { const f = join(a.root, `b${k++}.basalt`); await core.writeZip(f, [{ name: 'projet.json', data: Buffer.from(JSON.stringify(card)) }, ...files]); return f }, h = 'aaaaaaaaaaaa', g = 'bbbbbbbbbbbb'
  await assert.rejects(b.p.receive(await jar('3')), /n'est pas un projet Basalt/)
  await assert.rejects(b.p.receive(await bad({ format: 1, name: 'x', versions: [{ file: '../../x.jar' }] }, [])), /n'est pas un projet Basalt/)
  await assert.rejects(b.p.receive(await bad({ format: 2, name: 'x', versions: [{ file: `versions/${h}/m.jar` }] }, [])), /Mets Basalt à jour/)
  await assert.rejects(b.p.receive(await bad({ format: 1, name: 'x', versions: [{ file: `versions/${h}/m.jar` }, { file: `versions/${g}/m.jar` }] }, [{ name: `versions/${h}/m.jar`, path: await jar('1', 'un') }, { name: `versions/${g}/m.jar`, path: await jar('1', 'deux') }])), /contient un autre mod/)
  await assert.rejects(a.p.share(id, [], out), /au moins une version/)
  assert.equal((await b.p.list()).length, 1)
})

test('mes mods : projet, versions, installation, mise à jour et annulation', async () => {
  const root = await temp(), s = new core.Instances(root), p = new core.Projects(root, s, b => b), m = new core.Modrinth(root, s)
  const jar = async (name, files) => { const f = join(root, 'src', name); await core.writeZip(f, Object.entries(files).map(([name, d]) => ({ name, data: Buffer.from(typeof d === 'string' ? d : JSON.stringify(d)) }))); return f }
  const fabric = (version, mc, more = {}) => ({ 'fabric.mod.json': { id: 'monmod', name: 'Mon Mod', description: 'Test', version, icon: 'assets/i.png', depends: { minecraft: mc, 'fabric-api': '*', java: '>=21' }, ...more }, 'assets/i.png': 'PNG' })
  const a = await jar('monmod-1.0.0.jar', fabric('1.0.0', '~1.21.11')), b = await jar('monmod-1.1.0.jar', fabric('1.1.0', '~1.21.11')), c = await jar('monmod-old.jar', fabric('1.0.0', '1.21.1'))
  const { id, added } = await p.add([a, c, await jar('monmod-1.0.0-sources.jar', fabric('1.0.0', '*'))])
  assert.equal(added, 2)
  let mod = await p.get(id)
  assert.deepEqual([mod.name, mod.modId, mod.versions.length, mod.versions[0].needs, !!mod.icon], ['Mon Mod', 'monmod', 2, ['fabric-api'], true])

  const i = await s.create({ name: 'A', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 2048 }), dir = join(s.gameDir(i.id), 'mods')
  await m.addFile(i.id, await jar('ancien.jar', fabric('0.9', '*'))).catch(async () => { await mkdir(dir, { recursive: true }); await m.addFile(i.id, join(root, 'src', 'ancien.jar')) })
  const r = await p.install(i.id, id)
  assert.deepEqual([r.title, r.needs], ['Mon Mod', ['P7dR8mSH']])
  let now = (await s.get(i.id)).content
  assert.deepEqual(now.map(x => [x.file, x.enabled, x.versionName]).sort(), [['ancien.jar', false, undefined], ['monmod-1.0.0.jar', true, '1.0.0']])
  assert.deepEqual(await p.checkUpdates(i.id), [])

  await p.add([b], id)
  const [u] = await p.checkUpdates(i.id)
  assert.deepEqual([u.from, u.to], ['1.0.0', '1.1.0'])
  await s.update(i.id, x => { x.content.push({ kind: 'mod', file: 'api.jar', enabled: true, title: 'API', projectId: 'P7dR8mSH' }) }); await core.writeZip(join(dir, 'api.jar'), [{ name: 'x', data: Buffer.from('x') }])
  const one = await p.plan(i.id, [u]); assert.equal(one.length, 1)
  await m.applyUpdates(i.id, await p.plan(i.id, [u]), () => {})
  assert.deepEqual(await readFile(join(dir, 'monmod-1.1.0.jar')), await readFile(b)); await assert.rejects(access(join(dir, 'monmod-1.0.0.jar')))
  await s.undo(i.id); assert.deepEqual(await readFile(join(dir, 'monmod-1.0.0.jar')), await readFile(a))

  // Même numéro recompilé : il remplace l'ancien fichier, et l'instance le voit.
  await p.install(i.id, id, (await p.get(id)).versions[0].id)
  const again = await jar('monmod-1.1.0.jar', { ...fabric('1.1.0', '~1.21.11'), 'x.class': 'neuf' }); await p.add([again], id)
  mod = await p.get(id); assert.equal(mod.versions.length, 3); assert.equal((await p.checkUpdates(i.id)).length, 1)
  assert.equal((await readdir(join(root, 'projects', id.slice(4), 'versions'))).length, 3)

  assert.deepEqual((await p.versions(id, '1.21.1', 'quilt')).map(v => v.number), ['1.0.0'])
  const move = await p.planMove(await s.get(i.id), '1.21.1', 'fabric'); assert.equal(move.plans[0].update.to, '1.0.0')
  assert.equal((await p.planMove(await s.get(i.id), '1.21.1', 'forge')).off.length, 1)
  const forge = await s.create({ name: 'F', mcVersion: '1.21.1', loader: 'forge', memoryMb: 2048 }); await assert.rejects(p.install(forge.id, id, mod.versions[0].id), /Fabric/)

  const neo = await jar('neo-2.0.jar', { 'META-INF/neoforge.mods.toml': `modLoader="javafml"\n[[mods]]\nmodId="neomod" # id\nversion="\${file.jarVersion}"\ndisplayName="Néo"\ndescription=\'\'\'Deux\nlignes\'\'\'\n[[dependencies.neomod]]\nmodId="neoforge"\nversionRange="[21,)"\n[[dependencies.neomod]]\nmodId="minecraft"\nversionRange="[1.21.1,1.22)"`, 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\r\nImplementation-Version: 2.0.1\r\n' })
  await assert.rejects(p.add([neo], id), /autre mod/)
  const n = await p.get((await p.add([neo])).id); assert.deepEqual([n.name, n.versions[0].number, n.versions[0].loaders, n.versions[0].minecraft, n.description], ['Néo', '2.0.1', ['neoforge'], ['[1.21.1,1.22)'], 'Deux\nlignes'])
  await assert.rejects(p.add([await jar('rien.jar', { 'a.txt': 'x' })]), /pas un mod/); await assert.rejects(p.add(['x.zip']), /\.jar/)
  await assert.rejects(p.get('own:../../x')); assert.throws(() => p.jar(id, '../x'), /inconnue/)

  await p.update(id, { name: 'Renommé' }); assert.ok((await s.get(i.id)).content.some(x => x.title === 'Renommé'))
  await p.remove(id); now = (await s.get(i.id)).content; assert.ok(now.some(x => x.title === 'Renommé' && !x.projectId)); assert.equal((await p.list()).length, 1)
})

test('nettoyage : seuls les fichiers dont aucune instance ne se sert partent', async () => {
  const root = await temp(), S = new core.Instances(root), put = async (p, d = 'x') => { await mkdir(join(root, p, '..'), { recursive: true }); await writeFile(join(root, p), typeof d === 'string' ? d : JSON.stringify(d)) }
  const { id } = await S.create({ name: 'A', mcVersion: '1.21.1', loader: 'forge', loaderVersion: '52.0', memoryMb: 1024 })
  await put(`instances/${id}/minecraft/saves/M/level.dat`, 'monde')
  const lib = p => ({ name: 'a:b:1', downloads: { artifact: { path: p } } })
  for (const [v, x] of [['1.21.1', 'garde'], ['1.20.1', 'jette']]) {
    await put(`meta/versions/${v}-0123abcd.json`, { assetIndex: { id: x }, javaVersion: { component: `java-${x}` }, libraries: [lib(`${x}/l.jar`), { name: 'c:d:1' }] })
    await put(`versions/${v}/${v}.jar`); await put(`natives/${v}/lwjgl/n.so`); await put(`libraries/${x}/l.jar`); await put(`java/java-${x}-linux/bin/java`)
    const hash = (x === 'garde' ? 'aa' : 'bb').repeat(20); await put(`assets/indexes/${x}.json`, { objects: { s: { hash } } }); await put(`assets/objects/${hash.slice(0, 2)}/${hash}`)
  }
  await put('libraries/c/d/1/d-1.jar')
  for (const v of ['52.0', '51.0']) { await put(`meta/loaders/forge-1.21.1-${v}.json`, { profile: { libraries: [lib(`forge/${v}.jar`)] }, files: [`outil/${v}.jar`] }); await put(`libraries/forge/${v}.jar`); await put(`libraries/outil/${v}.jar`) }
  const there = p => access(join(root, p)).then(() => true, () => false)
  const s = await core.storage(root, S); assert.ok(s.unused > 0 && s.shared >= s.unused && s.instances[0].size >= 5)
  await core.clean(root, S)
  for (const p of ['versions/1.21.1/1.21.1.jar', 'natives/1.21.1/lwjgl/n.so', 'libraries/garde/l.jar', 'libraries/c/d/1/d-1.jar', 'java/java-garde-linux/bin/java', 'assets/indexes/garde.json', `assets/objects/aa/${'aa'.repeat(20)}`, 'libraries/forge/52.0.jar', 'libraries/outil/52.0.jar', 'meta/loaders/forge-1.21.1-52.0.json', `instances/${id}/minecraft/saves/M/level.dat`]) assert.ok(await there(p), p)
  for (const p of ['versions/1.20.1', 'natives/1.20.1', 'libraries/jette', 'java/java-jette-linux', 'assets/indexes/jette.json', 'assets/objects/bb', 'libraries/forge/51.0.jar', 'libraries/outil/51.0.jar', 'meta/loaders/forge-1.21.1-51.0.json']) assert.ok(!await there(p), p)
  assert.equal((await core.storage(root, S)).unused, 0)
})

test('rapport : aucune donnée personnelle', () => {
  const text = 'Setting user: Kiki_77\n/Users/marie/Library/x C:\\Users\\marie\\AppData\n--accessToken eyJab.cd.ef token: 0123456789abcdef\nmarie@exemple.fr sur MacBook-de-Marie\nConnecting to play.secret.fr, 25565\n10.1.2.3:25565 $2a$10$abcdefghijklmnopqrstuvwxyz\nJava 21.0.7 sodium-0.6.13.jar'
  const out = core.redact(text, ['Kiki_77'], '/Users/marie', 'marie', 'MacBook-de-Marie')
  assert.doesNotMatch(out, /kiki|marie|eyJ|0123456789abcdef|secret|10\.1\.2\.3|abcdefghij/i)
  assert.match(out, /Java 21\.0\.7 sodium-0\.6\.13\.jar/)
})

test('skins de la communauté : bras, têtes seules et adresses', async () => {
  const blank = (h = 64) => Buffer.alloc(64 * h * 4)
  const paint = (b, x, y, w, h) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) b.writeUInt32LE((0xff000000 + (i * 7 + j) % 9) >>> 0, (j * 64 + i) * 4); return b }
  const body = (arm, h) => paint(paint(paint(blank(h), 16, 20, 24, 12), 0, 20, 16, 12), 40, 20, arm === 3 ? 14 : 16, 12)
  assert.deepEqual(core.readSkin(body(4)), { slim: false, body: true })
  assert.deepEqual(core.readSkin(body(3)), { slim: true, body: true })
  assert.deepEqual(core.readSkin(body(4, 32)), { slim: false, body: true })
  assert.equal(core.readSkin(paint(blank(), 0, 0, 32, 16)).body, false)
  const c = new core.Community('/tmp/inexistant', () => null)
  await assert.rejects(c.texture('../../etc/passwd'), /Skin inconnu/)
  await assert.rejects(c.browse({ query: '', sort: 'recent', after: 'x&size=1' }), /Skin inconnu/)
})

test('apparence : changements partiels, valeurs refusées, retour au départ', () => {
  const m = core.mergeArt, image = 'basalt://app/art/x'
  assert.deepEqual({ ...m({ border: '#ffffff', image }, { scene: 2 }) }, { border: '#ffffff', image: undefined, scene: 2 })
  assert.equal(m({ image }, { border: '#FF0000' }).image, image)
  assert.equal(m({ image }, { border: '#FF0000' }).border, '#ff0000')
  assert.equal(m({ border: '#ffffff' }, { border: null }), undefined)
  assert.equal(m(undefined, { scene: 99, border: 'url(x)', nameless: 'oui', variant: -1 }), undefined)
  assert.equal(m({ scene: 1, nameless: true }, null), undefined)
})

test('serveurs : état, liste de Minecraft et doublons', async () => {
  const { createServer } = await import('node:net')
  const answer = { version: { name: '§aPaper 1.21.11', protocol: 1 }, players: { online: 12, max: 100 }, description: { text: '§lBien', extra: [{ text: 'venue\n  §6ici' }] }, favicon: 'data:image/png;base64,AAAA' }
  const vi = n => { const o = []; do { o.push(n > 127 ? n & 127 | 128 : n); n >>= 7 } while (n); return Buffer.from(o) }
  let mode = 'ok', asked
  const srv = createServer(s => { s.on('error', () => {}); s.once('data', d => {
    asked = d
    if (mode === 'bruit') return s.end(Buffer.from([255, 255, 255, 255, 255, 255]))
    if (mode === 'muet') return
    const j = Buffer.from(JSON.stringify(answer)), body = Buffer.concat([vi(0), vi(j.length), j]), all = Buffer.concat([vi(body.length), body])
    // Coupé en deux : la réponse d'un vrai serveur arrive rarement d'un seul bloc.
    s.write(all.subarray(0, 1)); setTimeout(() => s.write(all.subarray(1)), 20)
  }) })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const at = `127.0.0.1:${srv.address().port}`
  const { ping, ...r } = await core.pingServer(at)
  assert.deepEqual(r, { online: true, players: 12, max: 100, version: 'Paper 1.21.11', motd: 'Bienvenue\nici', icon: 'data:image/png;base64,AAAA' })
  assert.ok(ping >= 0 && asked.includes('127.0.0.1'))
  mode = 'bruit'; assert.deepEqual(await core.pingServer(at), { online: false })
  mode = 'muet'; assert.deepEqual(await core.pingServer(at, 200), { online: false })
  srv.close()
  assert.deepEqual(await core.pingServer('pas une adresse'), { online: false })

  const root = await temp(), dir = join(root, 'jeu'); await mkdir(dir)
  await core.addGameServer(dir, { name: 'Chez Zoé', address: 'zoe.fr' })
  await core.addGameServer(dir, { name: 'Autre', address: 'autre.fr:25570' })
  await core.addGameServer(dir, { name: 'Encore Zoé', address: 'ZOE.fr:25565' })
  assert.deepEqual(await core.gameServers(dir), [{ name: 'Autre', address: 'autre.fr:25570' }, { name: 'Chez Zoé', address: 'zoe.fr' }])
  // Les données inconnues de Basalt, et les noms spéciaux de Java, reviennent octet pour octet.
  const odd = new Map([['x', [12, Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.alloc(8, 7)])]], ['n', [8, '\xed\xa0\xbd\xed\xb8\x80']], ['servers', [9, { of: 0, items: [] }]]])
  const bytes = core.writeNbt(odd); assert.deepEqual(core.writeNbt(core.readNbt(bytes)), bytes)
  await writeFile(join(dir, 'servers.dat'), 'abîmé'); await core.addGameServer(dir, { name: 'a', address: 'a.fr' })
  assert.equal(await readFile(join(dir, 'servers.dat'), 'utf8'), 'abîmé'); assert.deepEqual(await core.gameServers(dir), [])

  const dir2 = join(root, 'jeu2'); await mkdir(dir2); await core.addGameServer(dir2, { name: 'Zoé', address: 'zoe.fr' }); await core.addGameServer(dir2, { name: '', address: 'b.fr' })
  const l = new core.Servers(root), a = await l.save({ address: ' Zoe.fr ' })
  assert.deepEqual([a.name, a.address], ['Zoe.fr', 'Zoe.fr'])
  await assert.rejects(l.save({ address: 'zoe.fr:25565' }), /déjà dans ta liste/); await assert.rejects(l.save({ address: 'a b' }), /invalide/); await assert.rejects(l.save({ id: 'x', name: 'y' }), /inconnu/)
  assert.equal((await l.save({ id: a.id, name: 'Zoé', instanceId: 'i' })).address, 'Zoe.fr')
  assert.equal(await l.take([{ id: 'j2', dir: dir2 }, { id: 'j', dir }]), 1); assert.equal(await l.take([{ id: 'j2', dir: dir2 }]), 0)
  assert.deepEqual((await l.list()).map(s => [s.name, s.instanceId]), [['Zoé', 'i'], ['b.fr', 'j2']])
  await l.remove(a.id); assert.equal((await l.list()).length, 1)
})

test('invitation : une instance et son serveur chez un ami', async () => {
  const a = await temp(), b = await temp(), A = new core.Instances(a), B = new core.Instances(b)
  const mc = { modrinth: new core.Modrinth(a, A), instances: A }, i = await A.create({ name: 'Entre amis', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 4096 })
  await mkdir(join(A.gameDir(i.id), 'config'), { recursive: true }); await writeFile(join(A.gameDir(i.id), 'config', 'x.json'), '{}'); await writeFile(join(A.gameDir(i.id), 'options.txt'), 'key:secret'); await writeFile(join(A.path(i.id), 'icon.png'), 'PNG')
  await A.update(i.id, x => { x.icon = `basalt://app/icon/${i.id}`; x.art = { scene: 4, border: '#ffffff' } })
  const out = join(a, 'ami.basalt')
  await core.writeInvite({ ...mc, id: i.id, out, loaderVersion: '0.19.2', server: { id: 'x', name: 'Zoé', address: 'zoe.fr' } })
  const names = []; await core.readZip(out, n => { names.push(n); return null })
  assert.ok(names.includes('overrides/config/x.json') && !names.some(n => /options|saves/.test(n)))
  const card = await core.readInvite(out)
  assert.deepEqual([card.name, card.loader, card.server, card.art.scene], ['Entre amis', 'fabric', { name: 'Zoé', address: 'zoe.fr' }, 4])
  let icon
  const got = await core.acceptInvite({ modrinth: new core.Modrinth(b, B), instances: B, path: out, card, memoryMb: 2048, step: () => () => {}, icon: async (id, png) => { icon = png.toString() } })
  assert.deepEqual([got.name, got.mcVersion, got.loader, got.loaderVersion, got.memoryMb, got.art.scene, icon], ['Entre amis', '1.21.11', 'fabric', '0.19.2', 2048, 4, 'PNG'])
  assert.equal(await readFile(join(B.gameDir(got.id), 'config', 'x.json'), 'utf8'), '{}')
  const s = new core.Servers(b), one = await s.invite(card.server, 'vieux'), two = await s.invite({ name: 'Autre', address: 'ZOE.fr:25565' }, got.id)
  assert.deepEqual([two.id, two.name, two.instanceId, (await s.list()).length], [one.id, 'Zoé', got.id, 1])
  const fake = async c => { const p = join(a, 'f.basalt'); await core.writeZip(p, [{ name: c === undefined ? 'projet.json' : 'invitation.json', data: Buffer.from(typeof c === 'string' ? c : JSON.stringify(c ?? {})) }]); return core.readInvite(p) }
  assert.equal(await fake(undefined), null); await assert.rejects(fake('{'), /abîmée/); await assert.rejects(fake({ format: 9 }), /plus récente/); await assert.rejects(fake({ format: 1, name: 'x', mcVersion: '1', loader: 'virus' }), /abîmée/)
  const odd = await fake({ format: 1, name: 'x', mcVersion: '1.21', loader: 'vanilla', server: { address: '--evil arg' }, icon: 'https://evil.fr/a.png', art: { scene: 99 } })
  assert.deepEqual([odd.server, odd.icon, odd.art], [undefined, undefined, undefined])
})

test('parties jouées : lues dans les journaux, sans doublon, puis résumées', async () => {
  const root = await temp(), I = new core.Instances(root), i = await I.create({ name: 'Un', mcVersion: '1.21.11', loader: 'vanilla', memoryMb: 2048 })
  const logs = join(I.gameDir(i.id), 'logs'); await mkdir(logs, { recursive: true })
  await writeFile(join(logs, 'latest.log'), '[10:00:00] [main/INFO]: a\n[10:00:01] [main/INFO]: a\n[10:30:00] [main/INFO]: b\n')
  const S = new core.Sessions(root, I), [one] = await S.list()
  assert.deepEqual([one.name, one.seconds], ['Un', 1800]); assert.ok(Math.abs(one.start + 1800_000 - Date.now()) < 5000)
  await I.duplicate(i.id); await writeFile(join(logs, 'latest.log'), '[10:00:00] [main/INFO]: a\n[10:00:01] [main/INFO]: a\n[10:30:00] [main/INFO]: b\n[11:00:00] [main/INFO]: c\n'); await I.update(i.id, x => { x.name = 'Renommée' })
  const again = await S.list(); assert.deepEqual(again.map(s => [s.name, s.seconds, s.start]), [['Renommée', 3600, one.start]])
  await I.remove(i.id); assert.equal((await S.list()).length, 1)

  const now = new Date(2026, 11, 30, 12).getTime(), at = (d, s, id = 'a') => ({ id, name: id, start: now - d * 86400_000, seconds: s })
  const st = core.statsOf([at(40, 100), at(9, 50, 'b'), at(3, 20), at(1, 900, 'b'), at(0, 60)], now)
  // Le 30 décembre 2026 est un mercredi : la semaine a commencé deux jours plus tôt.
  assert.deepEqual([st.total, st.week, st.lastWeek, st.streak, st.longest.seconds, st.weeks.length, st.weeks.at(-1).seconds, st.top.map(t => t.id)], [1130, 960, 70, 2, 900, 12, 960, ['b', 'a']])
  assert.equal(st.weeks.reduce((s, w) => s + w.seconds, 0), 1130); assert.equal(core.statsOf([], now).longest, undefined)
})

test('alertes des serveurs et copie des sauvegardes', async () => {
  const run = (o, list) => { let w; return list.map(n => { const [next, a] = core.watch(w, n === null ? { online: false } : { online: true, players: n }, o); w = next; return a?.kind ?? '-' }).join(' ') }
  assert.equal(run({ alertOpen: true }, [5, null, 5, null, null, 3, 4]), '- - - - - open -')
  assert.equal(run({ alertOpen: true }, [null, null, 2]), '- - open')
  assert.equal(run({ alertPlayers: 10 }, [12, 9, 12, 5, 11, 12, null, null, 15]), '- - - - players - - - players')
  assert.equal(run({ alertPlayers: 10 }, [2, 10]), '- players')

  const root = await temp(), I = new core.Instances(root), i = await I.create({ name: 'M', mcVersion: '1.21.11', loader: 'vanilla', memoryMb: 2048 }), V = new core.Saves(I), to = join(root, 'drive'), w = join(I.gameDir(i.id), 'saves', 'Monde')
  await mkdir(w, { recursive: true }); await writeFile(join(w, 'level.dat'), 'x')
  assert.equal(await V.autoBackup(i.id, undefined, Date.now() - 600_000), 0); assert.equal(await V.autoBackup(i.id), 1)
  await assert.rejects(V.copyBackups(i.id, to), /introuvable/); await mkdir(to)
  assert.equal(await V.copyBackups(i.id, to), 1); assert.equal(await V.copyBackups(i.id, to), 0)
  const names = await readdir(join(to, 'Basalt', i.id)); assert.ok(names.length === 1 && / auto\.zip$/.test(names[0]))
  const s = new core.Servers(root), x = await s.save({ address: 'a.fr', alertOpen: true, alertPlayers: 12.7 })
  assert.deepEqual([x.alertOpen, x.alertPlayers, (await s.save({ id: x.id, name: 'N' })).alertPlayers], [true, 12, 12])
  const y = await s.save({ id: x.id, alertOpen: false, alertPlayers: undefined }); assert.deepEqual([y.alertOpen, y.alertPlayers], [undefined, undefined])
})

test('nouveautés : la version publiée a les siennes', async () => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  assert.match(await readFile('src/ui/News.tsx', 'utf8'), new RegExp(`version: '${version.replaceAll('.', '\\.')}'`))
})

test('anglais : chaque texte a sa traduction', async () => {
  // Lit un texte entre accents graves, en remplaçant ${…} par {}, même imbriqué.
  const read = (s, i) => { let key = ''; for (; s[i] !== '`'; i++) { if (s[i] === '$' && s[i + 1] === '{') { let d = 1; for (i += 2; d; i++) { if (s[i] === '`') { i = read(s, i + 1)[1] } else if (s[i] === '{') d++; else if (s[i] === '}') d-- } i--; key += '{}' } else key += s[i] } return [key, i] }
  const missing = []
  for (const dir of ['ui', 'main', 'core']) for (const f of await readdir(`src/${dir}`)) {
    if (!/\.tsx?$/.test(f)) continue
    const s = await readFile(`src/${dir}/${f}`, 'utf8')
    const keys = [...s.matchAll(/(?<![.\w])fr`/g)].map(m => read(s, m.index + 3)[0])
    for (const m of s.matchAll(/(?:new Error|\bstep|\btask)\((['"`])/g)) keys.push(m[1] === '`' ? read(s, m.index + m[0].length)[0] : s.slice(m.index + m[0].length, s.indexOf(m[1], m.index + m[0].length)))
    for (const k of keys) if (!(k in core.en) && !/^(· )?Minecraft( \{\})?$|^\{\} : \{\}$/.test(k)) missing.push(`${f} : ${k}`)
  }
  assert.deepEqual(missing, [])
  for (const [k, v] of Object.entries(core.en)) assert.equal(v.split('{').length, k.split('{').length, k)
  try {
    core.setLang('en-US')
    assert.equal(core.fr`Supprimer « ${'A'} » ?`, 'Delete “A”?')
    assert.equal(core.tr('Le serveur a.b a répondu 500'), 'The server a.b answered 500')
    assert.equal(core.tr('« x » a besoin de « y » [4,), qui manque'), '“x” needs “y” [4,), which is missing')
    assert.equal(core.tr('Texte inconnu'), 'Texte inconnu')
  } finally { core.setLang('fr') }
})

test("serveurs : réglages, journal et explications", () => {
  const old = '#Minecraft server properties\nmotd=\\u00c9t\\u00e9 \\: chez moi\ngamemode=1\nserver-port=25565\nlevel-seed=\n'
  assert.deepEqual(core.parseProps(old), { motd: 'Été : chez moi', gamemode: 'creative', 'server-port': '25565', 'level-seed': '' })
  const next = core.patchProps(old, { motd: 'Noël\nici', gamemode: 'adventure', pvp: 'false' }, '1.12.2')
  assert.equal(next, '#Minecraft server properties\nmotd=No\\u00ebl\\nici\ngamemode=2\nserver-port=25565\nlevel-seed=\npvp=false\n')
  assert.equal(core.parseProps(next).motd, 'Noël\nici')
  assert.match(core.patchProps(old, { gamemode: 'adventure' }, '26.3'), /gamemode=adventure/)
  const t = '[10:00:00] [Server thread/INFO]'
  assert.deepEqual(core.readLine(`${t}: Steve joined the game`), { join: 'Steve' })
  assert.deepEqual(core.readLine(`${t}: System chat: Steve left the game`), { leave: 'Steve' })
  assert.deepEqual(core.readLine(`${t} [minecraft/DedicatedServer]: Done (1.5s)! For help, type "help"`), { ready: true })
  // Un joueur ne peut pas se faire passer pour le serveur.
  for (const l of ['<Steve> Alex joined the game', '<Steve> : Alex left the game', '[Not Secure] <Steve> Saved the game']) assert.deepEqual(core.readLine(`${t}: ${l}`), {})
  assert.match(core.explainHost(['**** FAILED TO BIND TO PORT!'], 25570).title, /25570/)
  assert.equal(core.explainHost(['Tout va bien'], 25565), null)
})

test('serveurs : rangés à part, mods et mondes gérés comme une instance', async t => {
  const root = await mkdtemp(join(tmpdir(), 'basalt-')); t.after(() => rm(root, { recursive: true, force: true }))
  const instances = new core.Instances(root), hosting = new core.Hosting({ root, instances, mojang: null, logs: () => [], onLog() {}, onChange() {}, onCrash() {} })
  const src = await instances.create({ name: 'Survie', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 2048 }), game = instances.gameDir(src.id)
  await mkdir(join(game, 'mods'), { recursive: true }); await mkdir(join(game, 'saves', 'Chez moi'), { recursive: true }); await mkdir(join(game, 'config'))
  await writeFile(join(game, 'saves', 'Chez moi', 'level.dat'), 'x'); await writeFile(join(game, 'config', 'a.json'), '{}')
  const jar = (name, j) => core.writeZip(join(game, 'mods', name), [{ name: 'fabric.mod.json', data: Buffer.from(JSON.stringify(j)) }])
  await jar('carte.jar', { id: 'carte', environment: 'client' })
  await jar('blocs.jar', { id: 'blocs', environment: '*', mixins: [{ config: 'a', environment: 'client' }] })
  const make = (o = {}) => hosting.create({ name: 'Mon serveur', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 2048, props: { motd: 'Salut' }, step: () => () => {}, ...o })
  const h = await make({ from: src.id, world: 'Chez moi' })
  assert.match(h.id, /^s--mon-serveur-/)
  assert.deepEqual(h.content.map(c => c.file), ['blocs.jar'])
  assert.deepEqual((await instances.list()).map(i => i.id), [src.id])
  const saves = new core.Saves(instances)
  assert.deepEqual((await saves.list(h.id)).worlds.map(w => w.folder), ['world'])
  await saves.backup(h.id, 'world'); await saves.restore(h.id, (await saves.list(h.id)).backups[0].file)
  await hosting.setHost(h.id, { world: 'world-restore' })
  assert.equal((await instances.get(h.id)).host.world, 'world-restore')
  await assert.rejects(hosting.setHost(h.id, { world: 'absent' }), /introuvable/)
  await assert.rejects(hosting.setHost(h.id, { port: 80 }), /1024/)
  const two = await make()
  assert.notEqual(two.host.port, h.host.port)
  await hosting.saveProps(h.id, { 'max-players': '5', 'server-port': '1', 'rcon.password': 'x' })
  assert.deepEqual(await hosting.props(h.id), { motd: 'Salut', 'level-seed': '', 'max-players': '5' })
  await writeFile(join(instances.gameDir(h.id), 'ops.json'), JSON.stringify([{ uuid: 'a', name: 'Steve', level: 4 }]))
  await hosting.player(h.id, 'deop', 'steve')
  assert.deepEqual((await hosting.people(h.id)).ops, [])
  await assert.rejects(hosting.player(h.id, 'op', 'a b; stop'), /valable/)
})

test('box : ouvre, prolonge et referme un port', async t => {
  let ip = '82.1.2.3', refuse = 725
  const calls = []
  const web = createHttp((q, r) => {
    if (q.method === 'GET') return r.end(`<root><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl</controlURL></service></root>`)
    let b = ''; q.on('data', d => { b += d }).on('end', () => {
      const action = /#(\w+)/.exec(q.headers.soapaction)[1], lease = /<NewLeaseDuration>(\d+)/.exec(b)?.[1]
      calls.push(lease ? `${action} ${/<NewInternalClient>([\d.]+)/.exec(b)[1]} ${lease}` : action)
      if (action === 'AddPortMapping' && refuse && (refuse !== 725 || lease !== '0')) { r.statusCode = 500; return r.end(`<errorCode>${refuse}</errorCode>`) }
      r.end(action === 'GetExternalIPAddress' ? `<NewExternalIPAddress>${ip}</NewExternalIPAddress>` : '<ok/>')
    })
  })
  await new Promise(ok => web.listen(0, '127.0.0.1', ok)); t.after(() => web.close())
  const box = createSocket('udp4'); await new Promise(ok => box.bind(0, '127.0.0.1', ok)); t.after(() => box.close())
  box.on('message', (_, from) => box.send(`HTTP/1.1 200 OK\r\nLOCATION: http://127.0.0.1:${web.address().port}/d.xml\r\n\r\n`, from.port, from.address))
  const open = () => core.openPort(25565, { address: '127.0.0.1', port: box.address().port }, 300)
  const o = await open()
  assert.equal(o.ip, ip); await o.close()
  assert.deepEqual(calls, ['GetExternalIPAddress', 'AddPortMapping 127.0.0.1 7200', 'AddPortMapping 127.0.0.1 0', 'DeletePortMapping'])
  refuse = 718; await assert.rejects(open(), /déjà ouvert/)
  ip = '100.70.1.2'; await assert.rejects(open(), /opérateur/)
  await assert.rejects(core.openPort(25565, { address: '127.0.0.1', port: 9 }, 100), /pas répondu/)
  assert.equal(core.homeAddress({ docker0: [{ family: 'IPv4', address: '172.17.0.1' }], en0: [{ family: 'IPv4', address: '192.168.1.20' }] }), '192.168.1.20')
})

test('mod en cause : trouve un mod, une combinaison, et respecte les dépendances', async () => {
  const list = [...Array(40)].map((_, i) => ({ file: `m${i}`, needs: i === 30 ? ['m3'] : [] })), tries = []
  const run = (bad, l = list, check) => { tries.length = 0; return core.narrow(l, async on => { tries.push(on); for (const p of l) if (on.includes(p.file)) assert.ok(p.needs.every(n => on.includes(n))); return bad(new Set(on)) }, check) }
  for (const i of [0, 17, 30, 39]) assert.deepEqual(await run(on => on.has(`m${i}`)), { files: [`m${i}`] })
  assert.ok(tries.length <= 9, `${tries.length} essais`)
  // Deux mods qui ne se supportent pas : seuls, ils marchent.
  assert.deepEqual((await run(on => on.has('m5') && on.has('m33'))).files.sort(), ['m33', 'm5'])
  assert.equal(await run(() => false), 'fine')
  assert.equal(await run(() => true), 'without')
  assert.deepEqual(await run(on => on.has('m1'), list.slice(0, 2), false), { files: ['m1'] })
})

test('mod en cause : lit les dépendances et remet toujours les mods', async t => {
  const root = await mkdtemp(join(tmpdir(), 'basalt-')); t.after(() => rm(root, { recursive: true, force: true }))
  const instances = new core.Instances(root), i = await instances.create({ name: 'A', mcVersion: '1.21.1', loader: 'fabric', memoryMb: 2048 }), mods = join(instances.gameDir(i.id), 'mods')
  const jar = async (name, files) => core.writeZip(join(mods, name), Object.entries(files).map(([n, d]) => ({ name: n, data: Buffer.isBuffer(d) ? d : Buffer.from(typeof d === 'string' ? d : JSON.stringify(d)) })))
  await jar('zlib.jar', { 'fabric.mod.json': { id: 'dedans' } }); const inner = await readFile(join(mods, 'zlib.jar'))
  await jar('zlib.jar', { 'fabric.mod.json': { id: 'zlib' }, 'META-INF/jars/dedans.jar': inner })
  await jar('a.jar', { 'fabric.mod.json': { id: 'a', depends: { dedans: '*', minecraft: '*' } } })
  await jar('b.jar', { 'META-INF/mods.toml': 'modLoader="javafml"\n[[mods]]\nmodId="b"\n[[dependencies.b]]\nmodId="a"\nmandatory=true\n[[dependencies.b]]\nmodId="c"\nmandatory=false' })
  await jar('c.jar', { 'plugin.yml': 'name: C\ndepend: [Zlib]\n' })
  await instances.toggle(i.id, 'mod', 'c.jar', true)
  const got = await core.pieces(instances, await instances.get(i.id), root)
  assert.deepEqual(got.map(p => p.file), ['zlib.jar', 'a.jar', 'b.jar', 'c.jar'])
  assert.deepEqual(got.map(p => p.needs), [[], ['zlib.jar'], ['a.jar'], ['zlib.jar']])
  const on = async () => (await instances.get(i.id)).content.filter(c => c.enabled).map(c => c.file).sort(), all = await on()
  const make = trial => { let end; const done = new Promise(ok => { end = (id, view, error) => ok({ view, error }) }); return { done, s: new core.Searches({ root, instances, trial, abort: async () => {}, onChange() {}, onEnd: end }) } }
  let one = make(async () => (await on()).includes('b.jar') ? 'crash' : 'ok')
  await one.s.start(i.id, true); assert.ok(one.s.busy(i.id)); await assert.rejects(one.s.start(i.id, true), /déjà/)
  assert.deepEqual((await one.done).view.result.mods.map(m => m.file), ['b.jar']); assert.deepEqual(await on(), all); assert.ok(!one.s.busy(i.id))
  one = make(async () => 'needs'); await one.s.start(i.id, true); assert.equal((await one.done).view.result.kind, 'needs'); assert.deepEqual(await on(), all)
  one = make(async () => { throw new Error('panne') }); await one.s.start(i.id, true); assert.equal((await one.done).error.message, 'panne'); assert.deepEqual(await on(), all)
  // À la main : Basalt se ferme au milieu, puis reprend où il en était.
  const reply = async (s, bad) => { for (let n = 0; n < 200 && s.list()[i.id]?.status !== 'asking'; n++) await new Promise(r => setTimeout(r, 5)); s.answer(i.id, await bad()) }
  const guilty = async () => (await on()).includes('c.jar')
  one = make(); await one.s.start(i.id, false); await reply(one.s, guilty); await reply(one.s, guilty); for (let n = 0; n < 200 && one.s.list()[i.id].status !== 'asking'; n++) await new Promise(r => setTimeout(r, 5))
  assert.notDeepEqual(await on(), all)
  const two = make(); await two.s.resume(); let over = false; void two.done.then(() => { over = true })
  while (!over) { if (two.s.list()[i.id]?.status === 'asking') two.s.answer(i.id, await guilty()); await new Promise(r => setTimeout(r, 5)) }
  assert.deepEqual((await two.done).view.result.mods.map(m => m.file), ['c.jar']); assert.deepEqual(await on(), all)
  const three = make(); await three.s.start(i.id, false); await three.s.stop(i.id); await three.done; assert.deepEqual(await on(), all)
})

test('serveurs Paper : plugins à leur place, journal, règles et dimensions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'basalt-')); t.after(() => rm(root, { recursive: true, force: true }))
  assert.deepEqual(core.readLine('[12:00:00 INFO]: Done (5.2s)! For help, type "help"'), { ready: true })
  assert.deepEqual(core.readLine('[12:00:00 INFO]: Steve joined the game'), { join: 'Steve' })
  assert.deepEqual(core.readLine('[12:00:00 INFO]: <Steve> Done (5.2s)!'), {})
  for (const l of ['Gamerule keep_inventory is currently set to: true', 'Game rule keep_inventory is currently set to true', 'minecraft:keep_inventory = true']) assert.deepEqual(core.readRule(l), ['keep_inventory', 'true'])
  assert.match(decodeURIComponent(core.searchUrl({ kind: 'mod', loader: 'paper', query: '', sort: 'relevance', offset: 0 })), /project_type:plugin.*categories:paper/)
  const instances = new core.Instances(root), hosting = new core.Hosting({ root, instances, mojang: null, logs: () => [], onLog() {}, onChange() {}, onCrash() {} }), saves = new core.Saves(instances)
  const h = await hosting.create({ name: 'P', mcVersion: '1.21.11', loader: 'paper', memoryMb: 2048, props: {}, step: () => () => {} }), dir = instances.gameDir(h.id)
  await mkdir(join(dir, 'plugins')); await writeFile(join(dir, 'plugins', 'x.jar'), 'x')
  assert.deepEqual((await instances.get(h.id)).content.map(c => c.file), ['x.jar'])
  await instances.toggle(h.id, 'mod', 'x.jar', false); assert.ok((await readdir(join(dir, 'plugins'))).includes('x.jar.disabled'))
  for (const w of ['world', 'world_nether']) { await mkdir(join(dir, 'saves', w), { recursive: true }); await writeFile(join(dir, 'saves', w, 'level.dat'), w) }
  assert.deepEqual((await saves.list(h.id)).worlds.map(w => w.folder), ['world'])
  await saves.backup(h.id, 'world'); await saves.restore(h.id, (await saves.list(h.id)).backups[0].file)
  assert.equal(await readFile(join(dir, 'saves', 'world-restore_nether', 'level.dat'), 'utf8'), 'world_nether')
  assert.equal(await hosting.rules(h.id), null)
  await hosting.setRule(h.id, 'keepInventory', 'true'); assert.deepEqual((await instances.get(h.id)).host.pending, { keepInventory: 'true' })
  await assert.rejects(hosting.setRule(h.id, 'keepInventory', 'true\nop x'), /inconnue/); await assert.rejects(hosting.setRule(h.id, 'constructor', '1'), /inconnue/)
  await hosting.setHost(h.id, { restart: true, backupEvery: 30, stopEmpty: 99999 }); const { host } = await instances.get(h.id)
  assert.deepEqual([host.restart, host.backupEvery, host.stopEmpty], [true, 30, 1440])
})

test('téléchargement : un 404 passager d’un serveur Maven ne fait pas échouer', async t => {
  const root = await mkdtemp(join(tmpdir(), 'basalt-')); t.after(() => { core.setFetch((u, i) => fetch(u, i)); return rm(root, { recursive: true, force: true }) })
  let calls = 0
  core.setFetch(async () => ++calls === 1 ? new Response('', { status: 404 }) : new Response('ok'))
  await core.download({ url: 'https://maven.exemple.fr/a.jar', path: join(root, 'a.jar') })
  assert.equal(await readFile(join(root, 'a.jar'), 'utf8'), 'ok'); assert.equal(calls, 2)
  calls = 0
  await assert.rejects(core.download({ url: 'https://cdn.exemple.fr/b.jar', path: join(root, 'b.jar') }), /404/); assert.equal(calls, 1)
})

test('version du Store : reprend les données de l’autre version sans y toucher', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'basalt-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const from = join(dir, 'a'), to = join(dir, 'b'), put = async (p, s) => { await mkdir(join(p, '..'), { recursive: true }); await writeFile(p, s) }
  assert.equal(await core.leftBehind(from, to), 0)
  await put(join(from, 'instances/x/minecraft/saves/M/level.dat'), 'monde'); await put(join(from, 'hosted/s--y/minecraft/basalt.pid'), '12'); await put(join(from, 'hosted/s--y/instance.json'), '{}')
  await put(join(from, 'skins/skins.json'), '[]'); await put(join(from, 'servers.json'), '[]'); await put(join(from, 'libraries/a.jar'), 'gros'); await put(join(from, 'settings.json'), '{"theme":"light"}'); await put(join(to, 'settings.json'), '{}')
  assert.equal(await core.leftBehind(from, to), 2)
  assert.deepEqual(await core.takeOver(from, to, () => {}), { theme: 'light' })
  assert.equal(await readFile(join(to, 'instances/x/minecraft/saves/M/level.dat'), 'utf8'), 'monde')
  assert.deepEqual((await readdir(to)).sort(), ['hosted', 'instances', 'servers.json', 'settings.json', 'skins', 'tmp']); assert.deepEqual(await readdir(join(to, 'tmp')), []); assert.deepEqual(await readdir(join(to, 'hosted/s--y')), ['instance.json', 'minecraft']); assert.deepEqual(await readdir(join(to, 'hosted/s--y/minecraft')), [])
  assert.equal(await readFile(join(from, 'hosted/s--y/minecraft/basalt.pid'), 'utf8'), '12'); assert.equal(await core.leftBehind(from, to), 0)
})

test('premier lancement : la version conseillée a déjà beaucoup de mods', async () => {
  const hits = { a: 500, b: 700, c: 1300, d: 2000 }, versions = Object.keys(hits)
  const modrinth = new core.Modrinth(); modrinth.search = async q => ({ hits: [], total: hits[q.mcVersion] })
  assert.equal(await modrinth.easyVersion(versions), 'c')
})

test('partage continu : les changements arrivent chez un ami, sans toucher aux siens', async () => {
  const a = await temp(), b = await temp(), A = new core.Instances(a), B = new core.Instances(b), cloud = join(a, 'Drive'); await mkdir(cloud)
  const mod = async (I, id, file, text = file) => { await mkdir(join(I.gameDir(id), 'mods'), { recursive: true }); await writeFile(join(I.gameDir(id), 'mods', file), text); await I.update(id, i => { i.content.push({ file, kind: 'mod', title: file.replace('.jar', ''), enabled: true }) }) }
  const i = await A.create({ name: 'Amis', mcVersion: '1.21.11', loader: 'fabric', memoryMb: 4096 }), file = join(cloud, 'Amis.basalt'), live = '11111111-2222-4333-8444-555555555555'
  await mod(A, i.id, 'un.jar'); await mod(A, i.id, 'deux.jar')
  await A.update(i.id, x => { x.share = { id: live, file } })
  const pub = () => core.publishLive({ root: a, modrinth: new core.Modrinth(a, A), instances: A, id: i.id, loaderVersion: '0.19.2' })
  await pub()
  const sent = (await A.get(i.id)).share
  assert.equal(sent.mark, core.liveMark(await A.get(i.id)))
  const card = await core.readInvite(file); assert.deepEqual([card.live.id, card.live.rev, card.live.items.map(x => x.title).sort()], [live, sent.at, ['deux', 'un']])
  const got = await core.acceptInvite({ modrinth: new core.Modrinth(b, B), instances: B, path: file, card, memoryMb: 2048, step: () => () => {}, icon: async () => {} })
  assert.deepEqual([(await B.get(got.id)).follow.rev, (await B.get(got.id)).follow.file], [sent.at, file])
  assert.equal(await core.stageLive(B, got.id, file), null)

  // L'ami ajoute un mod à lui ; le propriétaire en ajoute un et en retire un.
  await mod(B, got.id, 'perso.jar'); await writeFile(join(B.gameDir(got.id), 'options.txt'), 'fov:0.5')
  await mod(A, i.id, 'trois.jar'); await rm(join(A.gameDir(i.id), 'mods', 'un.jar')); await A.update(i.id, x => { x.content = x.content.filter(c => c.file !== 'un.jar') })
  assert.notEqual(core.liveMark(await A.get(i.id)), sent.mark)
  await pub()
  const next = await core.stageLive(B, got.id, file)
  assert.deepEqual([next.added, next.removed, next.changed], [['trois'], ['un'], []])
  assert.deepEqual((await readdir(join(B.gameDir(got.id), 'mods'))).sort(), ['deux.jar', 'perso.jar', 'un.jar'])
  let ready = 0
  await core.applyLive({ root: b, instances: B, id: got.id, step: () => () => {}, ready: async () => { ready++ } })
  assert.deepEqual((await readdir(join(B.gameDir(got.id), 'mods'))).sort(), ['deux.jar', 'perso.jar', 'trois.jar'])
  const end = await B.get(got.id)
  assert.deepEqual([ready, end.follow.next, end.follow.rev, await readFile(join(B.gameDir(got.id), 'options.txt'), 'utf8')], [1, undefined, next.rev, 'fov:0.5'])
  await assert.rejects(core.applyLive({ root: b, instances: B, id: got.id, step: () => () => {}, ready: async () => {} }), /rien de nouveau/)
  const twin = await B.duplicate(got.id); assert.equal(twin.follow, undefined)
  await B.update(got.id, x => { x.follow.id = 'autre' }); await assert.rejects(core.stageLive(B, got.id, file), /pas celui/)
  await rm(cloud, { recursive: true }); await assert.rejects(pub(), /introuvable/)

  assert.equal(core.directLink('https://drive.google.com/file/d/AbC_1-2/view?usp=sharing'), 'https://drive.usercontent.google.com/download?id=AbC_1-2&export=download&confirm=t')
  assert.equal(core.directLink('https://www.dropbox.com/scl/fi/x/a.basalt?rlkey=k&dl=0'), 'https://www.dropbox.com/scl/fi/x/a.basalt?rlkey=k&dl=1')
  for (const bad of ['http://a.fr/x', 'https://localhost/x', 'https://192.168.1.1/x', 'https://[::1]/x', 'https://a.fr:8080/x', 'https://u:p@a.fr/x', 'https://box.local/x', 'file:///etc/passwd', 'x', 'https://drive.google.com/drive/folders/abc']) assert.equal(core.directLink(bad), null, bad)
  const d = core.liveDiff([{ file: 'mods/a-1.jar', title: 'A', project: 'a', version: '1' }], [{ file: 'mods/a-2.jar', title: 'A', project: 'a', version: '2' }]); assert.deepEqual(d, { added: [], removed: [], changed: ['A'] })
})

test('réglages communs : les touches suivent, le reste non', async () => {
  const root = await temp(), I = new core.Instances(root), O = new core.Options(root, I), make = (name, mcVersion) => I.create({ name, mcVersion, loader: 'fabric', memoryMb: 2048 })
  const a = await make('A', '1.21.11'), b = await make('B', '1.20.1'), old = await make('C', '1.8.9'), solo = await make('D', '1.21.11')
  const put = (i, t) => writeFile(join(I.gameDir(i.id), 'options.txt'), t), get = i => readFile(join(I.gameDir(i.id), 'options.txt'), 'utf8')
  for (const i of [a, b, old, solo]) await mkdir(I.gameDir(i.id), { recursive: true })
  await put(a, 'version:4671\nkey_key.jump:key.keyboard.j\nkey_key.zoom:key.keyboard.c:CONTROL\nsoundCategory_master:0.3\nlang:fr_fr\nrenderDistance:32\nresourcePacks:["x"]\n')
  await put(b, 'version:3465\nkey_key.jump:key.keyboard.space\nkey_key.zoom:key.keyboard.v\nsoundCategory_master:1.0\nlang:en_us\nrenderDistance:8\n')
  await put(old, 'key_key.jump:57\nsoundCategory_master:1.0\nlang:en_US\n'); await put(solo, 'key_key.jump:key.keyboard.k\n')
  await I.update(solo.id, i => { i.ownOptions = true })
  await O.remember(a.id); for (const i of [b, old, solo]) await O.give(i.id)
  assert.equal(await get(b), 'version:3465\nkey_key.jump:key.keyboard.j\nkey_key.zoom:key.keyboard.v\nsoundCategory_master:0.3\nlang:fr_fr\nrenderDistance:8\n')
  assert.equal(await get(old), 'key_key.jump:57\nsoundCategory_master:0.3\nlang:fr_FR\n')
  assert.equal(await get(solo), 'key_key.jump:key.keyboard.k\n')
  assert.match(await readFile(join(I.gameDir(b.id), 'options.txt.avant-basalt'), 'utf8'), /space/)
  await O.remember(solo.id); await O.give(b.id); assert.match(await get(b), /keyboard\.j/)
})

test('Discord : le statut suit la partie, et rien sans Discord', async () => {
  const { createServer } = await import('node:net'), // Windows n'a pas de socket dans un dossier, mais des canaux nommés.
    path = process.platform === 'win32' ? `\\\\.\\pipe\\basalt-essai-${process.pid}` : join(await temp(), 'discord-ipc-0'), got = []
  const until = async f => { for (let n = 0; n < 200 && !f(); n++) await new Promise(r => setTimeout(r, 10)); assert.ok(f()) }
  const none = new core.Discord('', [path]); none.set({ details: 'x', state: 'y', start: 1 })
  const d = new core.Discord('42', [path + '-absent', path], 30); d.set({ details: 'A', state: 'Minecraft 1.21.11', start: 5 })
  await new Promise(r => setTimeout(r, 50))
  let sock
  const server = createServer(s => { sock = s; s.on('error', () => {}); s.on('data', b => { while (b.length) { const n = b.readInt32LE(4), op = b.readInt32LE(0), v = JSON.parse(b.subarray(8, 8 + n)); got.push([op, v]); if (op === 0) { const f = core.discordFrame(1, { evt: 'READY' }); s.write(f.subarray(0, 5)); setTimeout(() => s.write(f.subarray(5)), 5) } b = b.subarray(8 + n) } }) })
  try {
    await new Promise((ok, no) => { server.once('error', no); server.listen(path, ok) })
    await until(() => got.length === 2)
    assert.deepEqual(got[0], [0, { v: 1, client_id: '42' }])
    assert.deepEqual([got[1][1].cmd, got[1][1].args.activity], ['SET_ACTIVITY', { details: 'A ', state: 'Minecraft 1.21.11', timestamps: { start: 5 } }])
    sock.write(core.discordFrame(3, { a: 1 })); await until(() => got.length === 3); assert.deepEqual(got[2], [4, { a: 1 }])
    d.set(null); await until(() => got.length === 4); assert.equal(got[3][1].args.activity, undefined)
    // Discord redémarre pendant une partie.
    d.set({ details: 'Deux', state: 'zz', start: 6 }); await until(() => got.length === 5); sock.destroy(); await until(() => got.length === 7); assert.equal(got[6][1].args.activity.details, 'Deux')
  } finally { d.close(); sock?.destroy(); server.close() }
  assert.equal(core.discordPaths('win32', {})[0], '\\\\?\\pipe\\discord-ipc-0'); assert.equal(core.discordPaths('darwin', { TMPDIR: '/v/T/' })[0], join('/v/T/', 'discord-ipc-0'))
})

test('listes de mods : gardées sans doublon, puis triées selon ce qui existe', async () => {
  const L = new core.Lists(await temp()), it = (projectId, kind = 'mod') => ({ projectId, kind, title: projectId.toUpperCase() })
  await assert.rejects(L.save({ name: '  ' }), /nom/); await assert.rejects(L.save({ id: 'x', name: 'y' }), /introuvable/)
  const a = await L.save({ name: ' Base ', items: [it('a'), it('a'), it('b'), { projectId: 3, kind: 'mod' }, it('c', 'virus')] })
  assert.deepEqual([a.name, a.items.map(i => i.projectId)], ['Base', ['a', 'b']])
  // Deux enregistrements en même temps ne se marchent pas dessus.
  await Promise.all([L.save({ name: 'Deux' }), L.save({ id: a.id, name: 'Base 2' })])
  assert.deepEqual((await L.list()).map(l => [l.name, l.items.length]), [['Base 2', 2], ['Deux', 0]])
  await L.remove(a.id); assert.equal((await L.list()).length, 1)

  const items = [it('a'), it('b'), it('c'), it('d'), it('cf:7'), it('t', 'resourcepack')], inst = { mcVersion: '1.21.11', loader: 'fabric', content: [{ projectId: 'b' }, { curse: 7 }] }
  const versions = async i => { if (i.projectId === 'c') throw new core.HttpError(404, 'https://x.fr'); if (i.projectId === 'd') throw new Error('panne'); return i.projectId === 'a' ? [{}] : [] }
  const names = c => Object.fromEntries(Object.entries(c).map(([k, l]) => [k, l.map(i => i.projectId)]))
  assert.deepEqual(names(await core.checkList(items, inst, versions)), { ready: ['a'], have: ['b', 'cf:7'], missing: ['c', 't'], failed: ['d'] })
  assert.deepEqual(names(await core.checkList([it('a'), it('t', 'resourcepack')], { loader: 'vanilla', content: [] }, async () => [{}])), { ready: ['t'], have: [], missing: ['a'], failed: [] })
  assert.deepEqual(names(await core.checkList([it('a'), it('t', 'resourcepack')], { loader: 'fabric', host: {}, content: [] }, async () => [{}])), { ready: ['a'], have: [], missing: ['t'], failed: [] })
})

test('mes mondes : taille et dernière sauvegarde', async () => {
  const I = new core.Instances(await temp()), S = new core.Saves(I), i = await I.create({ name: 'Un', mcVersion: '1.21.11', loader: 'vanilla', memoryMb: 2048 })
  const w = join(I.gameDir(i.id), 'saves', 'Base'); await mkdir(join(w, 'region'), { recursive: true }); await writeFile(join(w, 'level.dat'), 'x'.repeat(10)); await writeFile(join(w, 'region', 'r.mca'), 'y'.repeat(500))
  const [a] = await S.overview(i.id); assert.deepEqual([a.owner, a.folder, a.size, a.saved, a.copies], [i.id, 'Base', 510, undefined, 0])
  await S.backup(i.id, 'Base'); const [b] = await S.overview(i.id); assert.ok(b.saved >= b.modified - 2000); assert.equal(b.copies, 1)
})
