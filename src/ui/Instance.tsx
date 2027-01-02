import { Archive, ChevronDown, Copy, Download, ExternalLink, FlaskConical, FolderOpen, History, ImagePlus, Layers, LifeBuoy, ListPlus, Mountain, Package, Play, Plus, RefreshCw, Search, Share, Trash2, TriangleAlert, Undo2, UserPlus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Backup, ContentItem, ContentKind, ContentUpdate, Instance, LoaderVersion, ProjectVersion, World } from '../shared/types'
import { fr, lang } from '../shared/i18n'
import { Emblem, Landscape } from './Columns'
import { Dialog, Empty, KIND_ONE, loaderName, PlayButton, Tabs, type Shared, type Tab } from './common'
import { FindCulprit, SearchCard } from './Culprit'
import { Shots } from './Shots'
import { MoveDialog, VersionDialog } from './Versions'
import { ago, api, canQuickPlay, fileSize, gigas, on, playtime } from './lib'
import { Help } from './Help'
import { SaveToList } from './Lists'
import { LiveBar } from './Live'

type Props = Shared & { inst: Instance; live: boolean }

export function InstancePage({ inst, view, sheet, ...p }: Shared & { inst: Instance; /** Sous le décor de Panorama, qui montre déjà l'instance en grand. */ sheet?: boolean; view: { tab?: Tab; focus?: string } }) {
  const [tab, setTab] = useState<Tab>(view.tab ?? 'content')
  useEffect(() => { if (view.tab) setTab(view.tab) }, [view])
  const [moving, setMoving] = useState(false)
  const live = p.state.running.includes(inst.id), crash = p.state.crashes[inst.id]
  const props = { ...p, inst, live }
  const version = <button className="version" disabled={live} title={fr`Changer de version`} onClick={() => setMoving(true)}>{inst.mcVersion} · {loaderName(inst)}{inst.loaderVersion && ` ${inst.loaderVersion}`}<ChevronDown /></button>
  return <>
    {sheet ? <div className="head sheet-head"><Emblem inst={inst} size={52} /><div className="row-text"><h2 className="clip">{inst.name}</h2><p>{version}</p></div><div className="actions">{p.state.settings.rust && <button className="icon" disabled={live} title={fr`Jouer en Rust`} aria-label={fr`Jouer en Rust`} onClick={() => p.rust(inst)}><FlaskConical /></button>}<button className="icon" title={fr`Inviter un ami`} aria-label={fr`Inviter un ami`} onClick={() => p.invite(inst)}><UserPlus /></button><button className="icon" title={fr`Ouvrir le dossier`} aria-label={fr`Ouvrir le dossier`} onClick={() => p.run(() => api.openFolder(inst.id))}><FolderOpen /></button><PlayButton {...props} /></div></div>
      : <section className="hero slim"><Landscape wide seed={inst.id} art={inst.art} />
      <div className="hero-text"><Emblem inst={inst} size={76} /><div><h1 className="clip">{inst.name}</h1><p>{version} · {playtime(inst)}</p></div>
        <div className="actions">{p.state.settings.rust && <button className="glass icon" disabled={live} title={fr`Jouer en Rust`} aria-label={fr`Jouer en Rust`} onClick={() => p.rust(inst)}><FlaskConical /></button>}<button className="glass icon" title={fr`Inviter un ami`} aria-label={fr`Inviter un ami`} onClick={() => p.invite(inst)}><UserPlus /></button><button className="glass icon" title={fr`Ouvrir le dossier`} aria-label={fr`Ouvrir le dossier`} onClick={() => p.run(() => api.openFolder(inst.id))}><FolderOpen /></button><PlayButton {...props} /></div></div>
    </section>}
    <SearchCard {...props} />
    <LiveBar {...props} />
    {crash && <div className="crash" role="alert"><TriangleAlert /><div><strong>{crash.title}</strong>{crash.details.map(d => <p key={d}>{d}</p>)}
      {crash.mods?.map(m => inst.content.some(c => c.kind === 'mod' && c.file === m.file && c.enabled) && <button key={m.file} disabled={live} onClick={() => p.run(async () => { await api.toggleContent(inst.id, 'mod', m.file, false); await api.dismissCrash(inst.id); p.play(inst) })}><Play />{fr`Désactiver`}{' '}{m.title}{' '}{fr`et relancer`}</button>)}
      {!crash.mods?.length && <FindCulprit {...props} />}
      {inst.history?.[0] && <button disabled={live} onClick={() => p.run(async () => { await undo(inst, p.say); await api.dismissCrash(inst.id) })}><Undo2 />{fr`Annuler la dernière mise à jour`}</button>}
      <div className="actions">{tab !== 'logs' && <button className="link" onClick={() => setTab('logs')}>{fr`Voir le journal`}</button>}<button className="link" onClick={() => p.report(inst.id)}>{fr`Signaler le problème`}</button></div></div><button className="icon" aria-label={fr`Fermer`} onClick={() => api.dismissCrash(inst.id)}><X /></button></div>}
    <Tabs value={tab} onChange={setTab} items={[['content', fr`Contenu`], ['worlds', fr`Mondes`], ['shots', fr`Captures`], ['logs', fr`Journal`], ['settings', fr`Réglages`]]} />
    {tab === 'content' && <Content {...props} focus={view.focus} />}
    {tab === 'worlds' && <Worlds {...props} />}
    {tab === 'shots' && <Shots {...props} />}
    {tab === 'logs' && <Logs id={inst.id} say={p.say} report={p.report} />}
    {tab === 'settings' && <Options key={inst.mcVersion + inst.loader} {...props} />}
    {moving && <MoveDialog inst={inst} close={() => setMoving(false)} say={p.say} />}
  </>
}

/** Annule la dernière mise à jour et dit ce qui est revenu. */
async function undo(inst: Instance, say: Shared['say']) {
  const back = await api.undoUpdate(inst.id)
  say(!back.length ? fr`Il ne restait rien à remettre` : back.length > 2 ? fr`${back.length} éléments remis en place` : fr`Ancienne version remise : ${back.join(', ')}` + (inst.history?.[0]?.pack ? fr`. Si tu as joué entre-temps, restaure tes mondes depuis l'onglet Mondes.` : ''))
}

/** Modpack de l'instance, avec sa nouvelle version quand il y en a une. */
function Pack({ inst, run, live, say }: Props) {
  const [next, setNext] = useState<ProjectVersion | null>(null)
  const [busy, setBusy] = useState(false)
  const pack = inst.pack
  useEffect(() => {
    let alive = true
    setNext(null)
    if (pack) api.packUpdate(inst.id).then(v => { if (alive) setNext(v) }, () => {})
    return () => { alive = false }
  }, [inst.id, pack?.versionId])
  if (!pack) return null
  const update = async (v: ProjectVersion) => { setBusy(true); await run(async () => { await api.updatePack(inst.id, v.id); say(fr`${pack.title} est passé en ${v.number}`) }); setBusy(false) }
  return <div className="pack" data-new={!!next || undefined}><Layers /><span><strong>{pack.title}</strong> {pack.versionName}<small>{next && !next.gameVersions.includes(inst.mcVersion) && <>{fr`Cette mise à jour passe à Minecraft ${next.gameVersions.at(-1)}.`} </>}{next ? fr`La version ${next.number} est sortie. Tes mondes, tes réglages et les mods que tu as ajoutés restent.` : fr`Les mods du modpack se mettent à jour tous ensemble.`}</small></span>
    {next && <button className="primary" disabled={busy || live} onClick={() => update(next)}><Download />{busy ? fr`Mise à jour…` : fr`Mettre à jour le modpack`}</button>}</div>
}

function MissingFiles({ inst, run }: Props) {
  if (!inst.missing) return null
  return <section className="missing" aria-label={fr`Fichiers à télécharger`}><strong>{inst.missing.length > 1 ? fr`${inst.missing.length} fichiers à prendre sur CurseForge` : fr`Un fichier à prendre sur CurseForge`}</strong>
    <p>{fr`Leurs auteurs ne les laissent télécharger que sur le site. Télécharge-les, puis dépose-les dans cette fenêtre.`}</p>
    <ul className="rows compact">{inst.missing.map(m => <li key={m.file}><div className="row-main"><span className="row-text"><strong className="clip">{m.title}</strong><small className="clip">{m.file}</small></span></div>
      <button onClick={() => run(() => api.openExternal(m.url))}><ExternalLink />{fr`Ouvrir la page`}</button>
      <button className="icon" aria-label={fr`Ignorer ${m.title}`} title={fr`Ignorer`} onClick={() => run(() => api.ignoreMissing(inst.id, m.file))}><X /></button></li>)}</ul></section>
}

export function Content(p: Props & { focus?: string; hosted?: boolean }) {
  const { hosted, inst, go, run, live, say } = p, last = inst.history?.[0]
  const [filter, setFilter] = useState('')
  const [kind, setKind] = useState<ContentKind | ''>('')
  const [updates, setUpdates] = useState<ContentUpdate[]>([])
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState<ContentItem | null>(null)
  const [listing, setListing] = useState(false)
  const listable = inst.loader === 'paper' ? [] : inst.content.flatMap(c => c.enabled && c.projectId ? [{ projectId: c.projectId, kind: c.kind, title: c.title, icon: c.icon }] : [])
  // De retour de la page d'un mod : on retrouve sa ligne.
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const row = p.focus && list.current?.querySelector<HTMLElement>(`[data-project="${CSS.escape(p.focus)}"]`)
    if (row) { row.scrollIntoView({ block: 'center' }); row.querySelector('button')?.focus({ preventScroll: true }) }
  }, [])
  const items = inst.content.filter(c => (!kind || c.kind === kind) && c.title.toLowerCase().includes(filter.toLowerCase()))
  const wait = async (fn: () => Promise<unknown>) => { setBusy(true); await run(fn); setBusy(false) }
  const check = () => wait(async () => { const u = await api.checkUpdates(inst.id); setUpdates(u); if (!u.length) say(fr`Tout est à jour`) })
  const apply = (list: ContentUpdate[]) => wait(async () => { await api.applyUpdates(inst.id, list); setUpdates(u => u.filter(x => !list.includes(x))); say(list.length > 1 ? fr`${list.length} éléments mis à jour` : fr`${list[0].title} est à jour`) })
  const add = <button className="primary" onClick={() => go({ page: 'discover', target: inst.id })}><Plus />{fr`Ajouter`}</button>
  if (!inst.content.length) return <><Pack {...p} /><MissingFiles {...p} /><Empty title={fr`Rien d'installé pour l'instant`}><p>{inst.loader === 'paper' ? fr`Ajoute des plugins depuis Modrinth, ou dépose des fichiers dans cette fenêtre. Tes joueurs n'ont rien à installer.` : hosted ? fr`Ajoute des mods depuis Modrinth ou CurseForge, ou dépose des fichiers dans cette fenêtre. Tes joueurs devront souvent avoir les mêmes.` : fr`Ajoute des mods, des textures ou des shaders depuis Modrinth ou CurseForge, ou dépose des fichiers dans cette fenêtre.`}</p>{add}</Empty></>
  return <><Pack {...p} /><MissingFiles {...p} />
    <div className="toolbar"><div className="search"><Search /><input type="search" aria-label={fr`Filtrer`} placeholder={fr`Filtrer le contenu (${inst.content.length})`} value={filter} onChange={e => setFilter(e.target.value)} /></div>
      {!hosted && <select aria-label={fr`Type`} value={kind} onChange={e => setKind(e.target.value as ContentKind | '')}><option value="">{fr`Tout`}</option><option value="mod">{fr`Mods`}</option><option value="resourcepack">{fr`Packs de textures`}</option><option value="shader">{fr`Shaders`}</option></select>}
      {updates.length ? <button disabled={busy || live} onClick={() => apply(updates)}><Download />{busy ? fr`Mise à jour…` : fr`Tout mettre à jour (${updates.length})`}</button>
        : <button disabled={busy} onClick={check}><RefreshCw className={busy ? 'spin' : ''} />{busy ? fr`Vérification…` : fr`Mises à jour`}</button>}<FindCulprit {...p} icon />{listable.length > 0 && <button className="icon" aria-label={fr`Garder ces mods dans une liste`} title={fr`Garder ces mods dans une liste`} onClick={() => setListing(true)}><ListPlus /></button>}{add}</div>
    {listing && <SaveToList lists={p.state.lists} items={listable} say={say} suggest={inst.name} close={() => setListing(false)} />}
    {live && <p className="note">{hosted ? inst.loader === 'paper' ? fr`Arrête le serveur pour modifier ses plugins.` : fr`Arrête le serveur pour modifier ses mods.` : fr`Ferme le jeu pour modifier le contenu.`}</p>}
    {last && <div className="undo"><span>{last.pack ? last.pack.version ? fr`Version changée, avant : ${last.pack.title}` : fr`${last.pack.title} mis à jour` : last.items.length > 1 ? fr`${last.items.length} éléments mis à jour` : fr`${last.items[0]?.old.title} mis à jour`} {ago(last.at)}</span><button disabled={busy || live} onClick={() => wait(async () => { await undo(inst, say); setUpdates([]) })}><Undo2 />{fr`Annuler`}</button></div>}
    {choosing && <VersionDialog id={choosing.projectId!} title={choosing.title} kind={choosing.kind} inst={inst} close={() => setChoosing(null)} install={v => wait(async () => {
      const added = await api.installProject(inst.id, choosing.projectId!, choosing.kind, v)
      setUpdates([]); say(added.length ? fr`Version changée : ${added.join(', ')}` : fr`À télécharger sur CurseForge : ouvre ${inst.name} pour voir le lien`)
    })} />}
    <ul className="rows compact" ref={list}>{items.map(c => {
      const u = updates.find(u => u.kind === c.kind && u.file === c.file)
      return <li key={c.kind + c.file} data-project={c.projectId} data-off={!c.enabled || undefined}>
        <button className="row-main" disabled={!c.projectId} onClick={() => go(c.projectId!.startsWith('own:') ? { page: 'projects', open: c.projectId, from: inst.id } : { page: 'discover', target: inst.id, kind: c.kind, open: c.projectId, from: inst.id })}>{c.icon ? <img src={c.icon} alt="" width={40} height={40} /> : <span className="noicon"><Package /></span>}
          <span className="row-text"><strong className="clip">{c.title}</strong><small className="clip">{inst.loader === 'paper' ? fr`Plugin` : KIND_ONE[c.kind]} · {c.versionName ?? c.file}{u && ` → ${u.to}`}</small></span></button>
        {u && <button disabled={busy || live} onClick={() => apply([u])}><Download />{fr`Mettre à jour`}</button>}
        {c.projectId && <button className="icon" aria-label={fr`Changer la version de ${c.title}`} title={fr`Changer de version`} disabled={live || busy} onClick={() => setChoosing(c)}><History /></button>}
        <input type="checkbox" className="switch" aria-label={fr`Activer ${c.title}`} disabled={live || busy} checked={c.enabled} onChange={e => { const v = e.target.checked; void run(() => api.toggleContent(inst.id, c.kind, c.file, v)) }} />
        <button className="icon" aria-label={fr`Supprimer ${c.title}`} title={fr`Supprimer`} disabled={live || busy} onClick={() => run(() => api.removeContent(inst.id, c.kind, c.file))}><Trash2 /></button></li>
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
  if (!data.worlds.length && !data.backups.length) return <Empty title={fr`Aucun monde`}><p>{fr`Les mondes solo que tu crées dans Minecraft apparaîtront ici, avec leurs sauvegardes.`}</p></Empty>
  const quick = canQuickPlay(inst.mcVersion) && !!state.account
  return <>
    {live && <p className="note">{fr`Ferme le jeu pour sauvegarder ou supprimer un monde.`}</p>}
    <ul className="rows">{data.worlds.map(w => <li key={w.folder}><div className="row-main">{w.icon ? <img src={w.icon} alt="" width={56} height={56} /> : <Emblem inst={{ id: w.folder }} size={56} />}
      <span className="row-text"><strong className="clip">{w.name}</strong><small className="clip">{fr`Joué`}{' '}{ago(w.modified)}{w.name !== w.folder && fr` · dossier ${w.folder}`}</small></span></div>
      {quick && <button disabled={live} onClick={() => play(inst, w.folder)}><Play />{fr`Jouer`}</button>}
      <button disabled={live} onClick={() => act(() => api.backupWorld(inst.id, w.folder), fr`${w.name} est sauvegardé`)}><Archive />{fr`Sauvegarder`}</button>
      <button className="icon" disabled={live} aria-label={fr`Supprimer ${w.name}`} title={fr`Supprimer`} onClick={() => setRemoving(w)}><Trash2 /></button></li>)}</ul>
    {data.backups.length > 0 && <><h2>{fr`Sauvegardes`}</h2><ul className="rows compact">{data.backups.map(b => <li key={b.file}><div className="row-main"><span className="row-text"><strong className="clip">{b.world}</strong><small>{new Date(b.created).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' })} · {fileSize(b.size)}{b.auto && fr` · automatique`}</small></span></div>
      <button onClick={() => act(() => api.restoreBackup(inst.id, b.file), fr`Monde restauré à côté des autres`)}><Undo2 />{fr`Restaurer`}</button></li>)}</ul></>}
    {removing && <Dialog title={fr`Supprimer « ${removing.name} » ?`} close={() => setRemoving(null)}><p>{fr`Le monde ira dans la corbeille de ton ordinateur. Ses sauvegardes restent ici.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>{fr`Garder`}</button><button className="danger" onClick={() => { const w = removing; setRemoving(null); void act(() => api.deleteWorld(inst.id, w.folder), fr`${w.name} est dans la corbeille`) }}>{fr`Supprimer`}</button></div></Dialog>}
  </>
}

export function Logs({ id, say, report, empty }: { id: string; empty?: string } & Pick<Shared, 'say' | 'report'>) {
  const [lines, setLines] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const box = useRef<HTMLPreElement>(null), stick = useRef(true), top = useRef(0)
  useEffect(() => {
    void api.logs(id).then(setLines)
    return on('log', l => { if (l.id === id) setLines(p => [...p, ...l.lines].slice(-5000)) })
  }, [id])
  useEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [lines])
  if (!lines.length) return <Empty title={fr`Journal vide`}><p>{empty ?? fr`Lance l'instance pour voir ici ce que Minecraft écrit.`}</p></Empty>
  const shown = filter ? lines.filter(l => l.toLowerCase().includes(filter.toLowerCase())) : lines
  return <><div className="toolbar"><div className="search"><Search /><input type="search" aria-label={fr`Filtrer le journal`} placeholder={fr`Filtrer le journal`} value={filter} onChange={e => setFilter(e.target.value)} /></div>
    <button onClick={() => navigator.clipboard.writeText(lines.join('\n')).then(() => say(fr`Journal copié`))}><Copy />{fr`Copier`}</button><button onClick={() => report(id)}><LifeBuoy />{fr`Signaler`}</button></div>
    <pre className="logs" ref={box} tabIndex={0} onScroll={e => { const b = e.currentTarget; // Seul un défilement vers le haut arrête de suivre : les lignes arrivent parfois plus vite que cet événement.
      if (b.scrollHeight - b.scrollTop - b.clientHeight < 40) stick.current = true
      else if (b.scrollTop < top.current) stick.current = false
      top.current = b.scrollTop }}>
      {shown.map((l, i) => <div key={i} data-level={/\[(?:[^\]]*\/)?(WARN|ERROR|FATAL)\]/.exec(l)?.[1]}>{l}</div>)}</pre></>
}

export function Memory({ value, max, onChange }: { value: number; max: number; onChange: (n: number) => void }) {
  return <label><span className="helped">{fr`Mémoire allouée`}<Help word="memory" /></span><div className="range"><input type="range" min={1024} max={Math.max(2048, Math.floor(max / 512) * 512)} step={512} value={value} onChange={e => onChange(+e.target.value)} /><output>{gigas(value)}</output></div>
    <small>{fr`Ton ordinateur a`}{' '}{gigas(max)}{fr`. 4 Go suffisent pour la plupart des modpacks légers.`}</small></label>
}

function Options({ inst, state, run, go, live, say, invite }: Props) {
  const pick = (i: Instance) => ({ name: i.name, memoryMb: i.memoryMb, jvmArgs: i.jvmArgs, width: i.width, height: i.height, fullscreen: !!i.fullscreen, server: i.server ?? '', group: i.group ?? '', ownOptions: !!i.ownOptions, autoBackup: !!i.autoBackup, loaderVersion: i.loaderVersion ?? '' })
  const init = pick(inst)
  const [builds, setBuilds] = useState<LoaderVersion[]>([])
  useEffect(() => { if (inst.loader !== 'vanilla') api.loaderVersions(inst.loader, inst.mcVersion).then(setBuilds, () => {}) }, [inst.loader, inst.mcVersion])
  const [d, setD] = useState(init)
  const dirty = JSON.stringify(d) !== JSON.stringify(init)
  const num = (s: string) => s ? Number(s) : undefined
  return <div className="options">
    <form className="settings" onSubmit={e => { e.preventDefault(); void run(async () => { const i = await api.updateInstance(inst.id, { ...d, width: d.width, height: d.height }); setD(pick(i)); say(fr`Réglages enregistrés`) }) }}>
      <label>{fr`Nom`}<input value={d.name} maxLength={60} onChange={e => setD({ ...d, name: e.target.value })} /></label>
      <datalist id="groups">{[...new Set(state.instances.map(i => i.group).filter(Boolean))].map(g => <option key={g} value={g} />)}</datalist>
      <Memory value={d.memoryMb} max={state.totalMemoryMb} onChange={memoryMb => setD({ ...d, memoryMb })} />
      <label className="line"><span>{fr`Plein écran`}</span><input type="checkbox" className="switch" checked={d.fullscreen} onChange={e => setD({ ...d, fullscreen: e.target.checked })} /></label>
      <label className="line"><span>{fr`Sauvegarder les mondes avant de jouer`}<small>{fr`Garde les 5 dernières sauvegardes automatiques de chaque monde.`}</small></span><input type="checkbox" className="switch" checked={d.autoBackup} onChange={e => setD({ ...d, autoBackup: e.target.checked })} /></label>
      <details><summary>{fr`Réglages avancés`}</summary><div className="settings">
      <fieldset><legend>{fr`Taille de la fenêtre`}</legend><div className="pair"><input type="number" min={320} max={7680} aria-label={fr`Largeur`} placeholder={fr`Largeur`} value={d.width ?? ''} onChange={e => setD({ ...d, width: num(e.target.value) })} /><span>×</span><input type="number" min={320} max={7680} aria-label={fr`Hauteur`} placeholder={fr`Hauteur`} value={d.height ?? ''} onChange={e => setD({ ...d, height: num(e.target.value) })} /></div><small>{fr`Laisse vide pour la taille habituelle de Minecraft.`}</small></fieldset>
      <label>{fr`Groupe`}<input value={d.group} maxLength={40} list="groups" placeholder={fr`Aucun`} onChange={e => setD({ ...d, group: e.target.value })} /><small>{fr`Les instances du même groupe sont rangées ensemble.`}</small></label>
      {state.settings.copyOptions === 'all' && <label className="line"><span>{fr`Réglages Minecraft à part`}<small>{fr`Cette instance garde ses propres touches et son propre volume.`}</small></span><input type="checkbox" className="switch" checked={d.ownOptions} onChange={e => setD({ ...d, ownOptions: e.target.checked })} /></label>}
      <label>{fr`Rejoindre un serveur au lancement`}<input value={d.server} spellCheck={false} placeholder={fr`play.exemple.fr`} onChange={e => setD({ ...d, server: e.target.value })} /><small>{fr`Laisse vide pour arriver au menu. Ne marche pas dans la démo.`}</small></label>
      {inst.loader !== 'vanilla' && <label><span className="helped">{fr`Version de`}{' '}{loaderName(inst)}<Help word="loader" /></span><select value={d.loaderVersion} disabled={live || !builds.length} onChange={e => setD({ ...d, loaderVersion: e.target.value })}>
        {!builds.some(b => b.version === d.loaderVersion) && <option value={d.loaderVersion}>{d.loaderVersion || fr`Choisie au premier lancement`}</option>}
        {builds.slice(0, 100).map(b => <option key={b.version} value={b.version}>{b.version}{b.recommended && inst.loader === 'forge' ? fr` (recommandée)` : ''}</option>)}</select><small>{fr`Change-la si un mod en demande une autre.`}</small></label>}
      <label><span className="helped">{fr`Arguments Java`}<Help word="java" /></span><input value={d.jvmArgs} spellCheck={false} placeholder="-XX:+UseZGC" onChange={e => setD({ ...d, jvmArgs: e.target.value })} /><small>{fr`Pour les utilisateurs avancés. Laisse vide en cas de doute.`}</small></label>
      </div></details>
      <div className="actions"><button className="primary" disabled={!dirty || !d.name.trim()}>{fr`Enregistrer`}</button></div>
    </form>
    <div className="manage">
      <button onClick={() => run(() => api.chooseIcon(inst.id))}><ImagePlus />{fr`Choisir une icône`}</button>
      {inst.icon && <button onClick={() => run(() => api.clearIcon(inst.id))}><Undo2 />{fr`Retirer l'icône`}</button>}
      <button onClick={() => run(() => api.chooseArt(inst.id))}><Mountain />{fr`Choisir un décor`}</button>
      {inst.art?.image && <button onClick={() => run(() => api.styleInstance(inst.id, { scene: null }))}><Undo2 />{fr`Remettre le décor d'origine`}</button>}
      <button disabled={live} onClick={() => run(async () => { const i = await api.duplicateInstance(inst.id); go({ page: 'instance', id: i.id }) })}><Copy />{fr`Dupliquer`}</button>
      <button onClick={() => invite(inst)}><UserPlus />{fr`Inviter un ami`}</button>
      <button onClick={() => run(async () => { if (await api.exportPack(inst.id)) say(fr`Modpack exporté, prêt à partager`) })}><Share />{fr`Exporter en modpack`}</button>
      {inst.pack && <button title={fr`Les mods se mettront à jour un par un`} disabled={live} onClick={() => run(async () => { await api.detachPack(inst.id); say(fr`Cette instance ne suit plus son modpack`) })}><Layers />{fr`Se détacher du modpack`}</button>}
      <button className="danger" disabled={live} onClick={() => run(async () => { if (await api.deleteInstance(inst.id)) go({ page: 'library' }) })}><Trash2 />{fr`Supprimer l'instance`}</button>
    </div>
  </div>
}
