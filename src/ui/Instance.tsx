import { Archive, Copy, Download, ExternalLink, FolderOpen, ImagePlus, Package, Play, Plus, RefreshCw, Search, Share, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Backup, ContentKind, ContentUpdate, Instance, LoaderVersion, Screenshot, World } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { Dialog, Empty, KIND_ONE, loaderName, PlayButton, Tabs, type Shared, type Tab } from './common'
import { ago, api, canQuickPlay, fileSize, gigas, on, playtime } from './lib'

type Props = Shared & { inst: Instance; live: boolean }

export function InstancePage({ inst, view, ...p }: Shared & { inst: Instance; view: { tab?: Tab } }) {
  const [tab, setTab] = useState<Tab>(view.tab ?? 'content')
  useEffect(() => { if (view.tab) setTab(view.tab) }, [view])
  const live = p.state.running.includes(inst.id), crash = p.state.crashes[inst.id]
  const props = { ...p, inst, live }
  return <>
    <section className="hero slim"><Landscape wide seed={inst.id} />
      <div className="hero-text"><Emblem inst={inst} size={76} /><div><h1 className="clip">{inst.name}</h1><p>{inst.mcVersion} · {loaderName(inst)}{inst.loaderVersion && ` ${inst.loaderVersion}`} · {playtime(inst)}</p></div>
        <div className="actions"><button className="glass icon" title="Ouvrir le dossier" aria-label="Ouvrir le dossier" onClick={() => p.run(() => api.openFolder(inst.id))}><FolderOpen /></button><PlayButton {...props} /></div></div>
    </section>
    {crash && <div className="crash" role="alert"><TriangleAlert /><div><strong>{crash.title}</strong>{crash.details.map(d => <p key={d}>{d}</p>)}
      {crash.mods?.map(m => inst.content.some(c => c.kind === 'mod' && c.file === m.file && c.enabled) && <button key={m.file} disabled={live} onClick={() => p.run(async () => { await api.toggleContent(inst.id, 'mod', m.file, false); await api.dismissCrash(inst.id); p.play(inst) })}><Play />Désactiver {m.title} et relancer</button>)}
      {inst.history?.[0] && <button disabled={live} onClick={() => p.run(async () => { await undo(inst, p.say); await api.dismissCrash(inst.id) })}><Undo2 />Annuler la dernière mise à jour</button>}
      {tab !== 'logs' && <button className="link" onClick={() => setTab('logs')}>Voir le journal</button>}</div><button className="icon" aria-label="Fermer" onClick={() => api.dismissCrash(inst.id)}><X /></button></div>}
    <Tabs value={tab} onChange={setTab} items={[['content', 'Contenu'], ['worlds', 'Mondes'], ['shots', 'Captures'], ['logs', 'Journal'], ['settings', 'Réglages']]} />
    {tab === 'content' && <Content {...props} />}
    {tab === 'worlds' && <Worlds {...props} />}
    {tab === 'shots' && <Shots {...props} />}
    {tab === 'logs' && <Logs id={inst.id} say={p.say} />}
    {tab === 'settings' && <Options {...props} />}
  </>
}

/** Annule la dernière mise à jour et dit ce qui est revenu. */
async function undo(inst: Instance, say: Shared['say']) {
  const back = await api.undoUpdate(inst.id)
  say(!back.length ? 'Il ne restait rien à remettre' : back.length > 2 ? `${back.length} éléments remis en place` : `Ancienne version remise : ${back.join(', ')}`)
}

function MissingFiles({ inst, run }: Props) {
  if (!inst.missing) return null
  return <section className="missing" aria-label="Fichiers à télécharger"><strong>{inst.missing.length > 1 ? `${inst.missing.length} fichiers à prendre sur CurseForge` : 'Un fichier à prendre sur CurseForge'}</strong>
    <p>Leurs auteurs ne les laissent télécharger que sur le site. Télécharge-les, puis dépose-les dans cette fenêtre.</p>
    <ul className="rows compact">{inst.missing.map(m => <li key={m.file}><div className="row-main"><span className="row-text"><strong className="clip">{m.title}</strong><small className="clip">{m.file}</small></span></div>
      <button onClick={() => run(() => api.openExternal(m.url))}><ExternalLink />Ouvrir la page</button>
      <button className="icon" aria-label={`Ignorer ${m.title}`} title="Ignorer" onClick={() => run(() => api.ignoreMissing(inst.id, m.file))}><X /></button></li>)}</ul></section>
}

function Content(p: Props) {
  const { inst, go, run, live, say } = p, last = inst.history?.[0]
  const [filter, setFilter] = useState('')
  const [kind, setKind] = useState<ContentKind | ''>('')
  const [updates, setUpdates] = useState<ContentUpdate[]>([])
  const [busy, setBusy] = useState(false)
  const items = inst.content.filter(c => (!kind || c.kind === kind) && c.title.toLowerCase().includes(filter.toLowerCase()))
  const wait = async (fn: () => Promise<unknown>) => { setBusy(true); await run(fn); setBusy(false) }
  const check = () => wait(async () => { const u = await api.checkUpdates(inst.id); setUpdates(u); if (!u.length) say('Tout est à jour') })
  const apply = (list: ContentUpdate[]) => wait(async () => { await api.applyUpdates(inst.id, list); setUpdates(u => u.filter(x => !list.includes(x))); say(list.length > 1 ? `${list.length} éléments mis à jour` : `${list[0].title} est à jour`) })
  const add = <button className="primary" onClick={() => go({ page: 'discover', target: inst.id })}><Plus />Ajouter</button>
  if (!inst.content.length) return <><MissingFiles {...p} /><Empty title="Rien d'installé pour l'instant"><p>Ajoute des mods, des textures ou des shaders depuis Modrinth ou CurseForge, ou dépose des fichiers dans cette fenêtre.</p>{add}</Empty></>
  return <><MissingFiles {...p} />
    <div className="toolbar"><div className="search"><Search /><input type="search" aria-label="Filtrer" placeholder={`Filtrer le contenu (${inst.content.length})`} value={filter} onChange={e => setFilter(e.target.value)} /></div>
      <select aria-label="Type" value={kind} onChange={e => setKind(e.target.value as ContentKind | '')}><option value="">Tout</option><option value="mod">Mods</option><option value="resourcepack">Packs de textures</option><option value="shader">Shaders</option></select>
      {updates.length ? <button disabled={busy || live} onClick={() => apply(updates)}><Download />{busy ? 'Mise à jour…' : `Tout mettre à jour (${updates.length})`}</button>
        : <button disabled={busy} onClick={check}><RefreshCw className={busy ? 'spin' : ''} />{busy ? 'Vérification…' : 'Mises à jour'}</button>}{add}</div>
    {live && <p className="note">Ferme le jeu pour modifier le contenu.</p>}
    {last && <div className="undo"><span>{last.items.length > 1 ? `${last.items.length} éléments mis à jour` : `${last.items[0]?.old.title} mis à jour`} {ago(last.at)}</span><button disabled={busy || live} onClick={() => wait(async () => { await undo(inst, say); setUpdates([]) })}><Undo2 />Annuler</button></div>}
    <ul className="rows compact">{items.map(c => {
      const u = updates.find(u => u.kind === c.kind && u.file === c.file)
      return <li key={c.kind + c.file} data-off={!c.enabled || undefined}>
        <button className="row-main" disabled={!c.projectId} onClick={() => go({ page: 'discover', target: inst.id, kind: c.kind, open: c.projectId })}>{c.icon ? <img src={c.icon} alt="" width={40} height={40} /> : <span className="noicon"><Package /></span>}
          <span className="row-text"><strong className="clip">{c.title}</strong><small className="clip">{KIND_ONE[c.kind]} · {c.versionName ?? c.file}{u && ` → ${u.to}`}</small></span></button>
        {u && <button disabled={busy || live} onClick={() => apply([u])}><Download />Mettre à jour</button>}
        <input type="checkbox" className="switch" aria-label={`Activer ${c.title}`} disabled={live || busy} checked={c.enabled} onChange={e => { const v = e.target.checked; void run(() => api.toggleContent(inst.id, c.kind, c.file, v)) }} />
        <button className="icon" aria-label={`Supprimer ${c.title}`} title="Supprimer" disabled={live || busy} onClick={() => run(() => api.removeContent(inst.id, c.kind, c.file))}><Trash2 /></button></li>
    })}</ul>
  </>
}

function Worlds({ inst, live, run, play, state, say }: Props) {
  const [data, setData] = useState<{ worlds: World[]; backups: Backup[] } | null>(null)
  const [removing, setRemoving] = useState<World | null>(null)
  const load = useCallback(() => run(async () => setData(await api.worlds(inst.id))), [inst.id, run])
  useEffect(() => { void load() }, [load, live])
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); say(done) })
  if (!data) return null
  if (!data.worlds.length && !data.backups.length) return <Empty title="Aucun monde"><p>Les mondes solo que tu crées dans Minecraft apparaîtront ici, avec leurs sauvegardes.</p></Empty>
  const quick = canQuickPlay(inst.mcVersion) && !!state.account
  return <>
    {live && <p className="note">Ferme le jeu pour sauvegarder ou supprimer un monde.</p>}
    <ul className="rows">{data.worlds.map(w => <li key={w.folder}><div className="row-main">{w.icon ? <img src={w.icon} alt="" width={56} height={56} /> : <Emblem inst={{ id: w.folder }} size={56} />}
      <span className="row-text"><strong className="clip">{w.name}</strong><small className="clip">Joué {ago(w.modified)}{w.name !== w.folder && ` · dossier ${w.folder}`}</small></span></div>
      {quick && <button disabled={live} onClick={() => play(inst, w.folder)}><Play />Jouer</button>}
      <button disabled={live} onClick={() => act(() => api.backupWorld(inst.id, w.folder), `${w.name} est sauvegardé`)}><Archive />Sauvegarder</button>
      <button className="icon" disabled={live} aria-label={`Supprimer ${w.name}`} title="Supprimer" onClick={() => setRemoving(w)}><Trash2 /></button></li>)}</ul>
    {data.backups.length > 0 && <><h2>Sauvegardes</h2><ul className="rows compact">{data.backups.map(b => <li key={b.file}><div className="row-main"><span className="row-text"><strong className="clip">{b.world}</strong><small>{new Date(b.created).toLocaleString('fr', { dateStyle: 'long', timeStyle: 'short' })} · {fileSize(b.size)}{b.auto && ' · automatique'}</small></span></div>
      <button onClick={() => act(() => api.restoreBackup(inst.id, b.file), 'Monde restauré à côté des autres')}><Undo2 />Restaurer</button></li>)}</ul></>}
    {removing && <Dialog title={`Supprimer « ${removing.name} » ?`} close={() => setRemoving(null)}><p>Le monde ira dans la corbeille de ton ordinateur. Ses sauvegardes restent ici.</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>Annuler</button><button className="danger" onClick={() => { const w = removing; setRemoving(null); void act(() => api.deleteWorld(inst.id, w.folder), `${w.name} est dans la corbeille`) }}>Supprimer</button></div></Dialog>}
  </>
}

function Shots({ inst, run, live, say }: Props) {
  const [shots, setShots] = useState<Screenshot[] | null>(null)
  const load = useCallback(() => run(async () => setShots(await api.screenshots(inst.id))), [inst.id, run])
  useEffect(() => { void load() }, [load, live])
  if (!shots) return null
  if (!shots.length) return <Empty title="Aucune capture"><p>Appuie sur F2 en jeu (Fn + F2 sur certains Mac). Tes images arriveront ici.</p></Empty>
  return <ul className="gallery">{shots.map(s => <li key={s.file}>
    <button className="shot" aria-label={`Ouvrir ${s.file}`} onClick={() => run(() => api.screenshot(inst.id, s.file, 'open'))}><img src={s.url} alt="" loading="lazy" /></button>
    <div><small>{ago(s.taken)}</small><button className="icon" aria-label="Copier l'image" title="Copier l'image" onClick={() => run(async () => { await api.screenshot(inst.id, s.file, 'copy'); say('Image copiée') })}><Copy /></button>
      <button className="icon" aria-label="Mettre à la corbeille" title="Mettre à la corbeille" onClick={() => run(async () => { await api.screenshot(inst.id, s.file, 'trash'); await load() })}><Trash2 /></button></div></li>)}</ul>
}

function Logs({ id, say }: { id: string; say: Shared['say'] }) {
  const [lines, setLines] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const box = useRef<HTMLPreElement>(null), stick = useRef(true)
  useEffect(() => {
    void api.logs(id).then(setLines)
    return on('log', l => { if (l.id === id) setLines(p => [...p, ...l.lines].slice(-5000)) })
  }, [id])
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [lines])
  if (!lines.length) return <Empty title="Journal vide"><p>Lance l'instance pour voir ici ce que Minecraft écrit.</p></Empty>
  const shown = filter ? lines.filter(l => l.toLowerCase().includes(filter.toLowerCase())) : lines
  return <><div className="toolbar"><div className="search"><Search /><input type="search" aria-label="Filtrer le journal" placeholder="Filtrer le journal" value={filter} onChange={e => setFilter(e.target.value)} /></div>
    <button onClick={() => navigator.clipboard.writeText(lines.join('\n')).then(() => say('Journal copié'))}><Copy />Copier</button></div>
    <pre className="logs" ref={box} tabIndex={0} onScroll={e => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }}>
      {shown.map((l, i) => <div key={i} data-level={/\[(?:[^\]]*\/)?(WARN|ERROR|FATAL)\]/.exec(l)?.[1]}>{l}</div>)}</pre></>
}

export function Memory({ value, max, onChange }: { value: number; max: number; onChange: (n: number) => void }) {
  return <label>Mémoire allouée<div className="range"><input type="range" min={1024} max={Math.max(2048, Math.floor(max / 512) * 512)} step={512} value={value} onChange={e => onChange(+e.target.value)} /><output>{gigas(value)}</output></div>
    <small>Ton ordinateur a {gigas(max)}. 4 Go suffisent pour la plupart des modpacks légers.</small></label>
}

function Options({ inst, state, run, go, live, say }: Props) {
  const pick = (i: Instance) => ({ name: i.name, memoryMb: i.memoryMb, jvmArgs: i.jvmArgs, width: i.width, height: i.height, fullscreen: !!i.fullscreen, server: i.server ?? '', autoBackup: !!i.autoBackup, loaderVersion: i.loaderVersion ?? '' })
  const init = pick(inst)
  const [builds, setBuilds] = useState<LoaderVersion[]>([])
  useEffect(() => { if (inst.loader !== 'vanilla') api.loaderVersions(inst.loader, inst.mcVersion).then(setBuilds, () => {}) }, [inst.loader, inst.mcVersion])
  const [d, setD] = useState(init)
  const dirty = JSON.stringify(d) !== JSON.stringify(init)
  const num = (s: string) => s ? Number(s) : undefined
  return <div className="options">
    <form className="settings" onSubmit={e => { e.preventDefault(); void run(async () => { const i = await api.updateInstance(inst.id, { ...d, width: d.width, height: d.height }); setD(pick(i)); say('Réglages enregistrés') }) }}>
      <label>Nom<input value={d.name} maxLength={60} onChange={e => setD({ ...d, name: e.target.value })} /></label>
      <Memory value={d.memoryMb} max={state.totalMemoryMb} onChange={memoryMb => setD({ ...d, memoryMb })} />
      <fieldset><legend>Taille de la fenêtre</legend><div className="pair"><input type="number" min={320} max={7680} aria-label="Largeur" placeholder="Largeur" value={d.width ?? ''} onChange={e => setD({ ...d, width: num(e.target.value) })} /><span>×</span><input type="number" min={320} max={7680} aria-label="Hauteur" placeholder="Hauteur" value={d.height ?? ''} onChange={e => setD({ ...d, height: num(e.target.value) })} /></div><small>Laisse vide pour la taille habituelle de Minecraft.</small></fieldset>
      <label className="line"><span>Plein écran</span><input type="checkbox" className="switch" checked={d.fullscreen} onChange={e => setD({ ...d, fullscreen: e.target.checked })} /></label>
      <label className="line"><span>Sauvegarder les mondes avant de jouer<small>Garde les 5 dernières sauvegardes automatiques de chaque monde.</small></span><input type="checkbox" className="switch" checked={d.autoBackup} onChange={e => setD({ ...d, autoBackup: e.target.checked })} /></label>
      <label>Rejoindre un serveur au lancement<input value={d.server} spellCheck={false} placeholder="play.exemple.fr" onChange={e => setD({ ...d, server: e.target.value })} /><small>Laisse vide pour arriver au menu. Ne marche pas dans la démo.</small></label>
      {inst.loader !== 'vanilla' && <label>Version de {loaderName(inst)}<select value={d.loaderVersion} disabled={live || !builds.length} onChange={e => setD({ ...d, loaderVersion: e.target.value })}>
        {!builds.some(b => b.version === d.loaderVersion) && <option value={d.loaderVersion}>{d.loaderVersion || 'Choisie au premier lancement'}</option>}
        {builds.slice(0, 100).map(b => <option key={b.version} value={b.version}>{b.version}{b.recommended && inst.loader === 'forge' ? ' (recommandée)' : ''}</option>)}</select><small>Change-la si un mod en demande une autre.</small></label>}
      <label>Arguments Java<input value={d.jvmArgs} spellCheck={false} placeholder="-XX:+UseZGC" onChange={e => setD({ ...d, jvmArgs: e.target.value })} /><small>Pour les utilisateurs avancés. Laisse vide en cas de doute.</small></label>
      <div className="actions"><button className="primary" disabled={!dirty || !d.name.trim()}>Enregistrer</button></div>
    </form>
    <div className="manage">
      <button onClick={() => run(() => api.chooseIcon(inst.id))}><ImagePlus />Choisir une icône</button>
      {inst.icon && <button onClick={() => run(() => api.clearIcon(inst.id))}><Undo2 />Retirer l'icône</button>}
      <button disabled={live} onClick={() => run(async () => { const i = await api.duplicateInstance(inst.id); go({ page: 'instance', id: i.id }) })}><Copy />Dupliquer</button>
      <button onClick={() => run(async () => { if (await api.exportPack(inst.id)) say('Modpack exporté, prêt à partager') })}><Share />Exporter en modpack</button>
      <button className="danger" disabled={live} onClick={() => run(async () => { if (await api.deleteInstance(inst.id)) go({ page: 'library' }) })}><Trash2 />Supprimer l'instance</button>
    </div>
  </div>
}
