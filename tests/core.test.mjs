import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, access, mkdir, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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
