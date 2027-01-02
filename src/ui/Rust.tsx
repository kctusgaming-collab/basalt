import { ArrowLeft, Check, Download, FlaskConical, FilePlus, FolderOpen, LoaderCircle, RefreshCw, Trash2, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { AppState, Instance, RustFile, RustInfo, RustMod } from '../shared/types'
import { Dialog, type Shared } from './common'
import { api } from './lib'

const VERDICT: Record<RustMod['verdict'], string> = { works: fr`Marche`, partly: fr`En partie`, no: fr`Impossible`, unknown: fr`Pas pu vérifier` }

/** Ce que donnent les mods de l'instance, et leur conversion. */
function Mods({ inst, state, back }: { inst: Instance; state: AppState; back: () => void }) {
  const [list, setList] = useState<RustMod[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [failed, setFailed] = useState<string[]>([])
  const at = state.tasks.find(t => (t.title === fr`Lecture de tes mods` || t.title === fr`Conversion de tes mods`) && t.status === 'running')
  const go = useCallback(async (convert?: string[]) => {
    setBusy(true); setError('')
    try { if (convert) setFailed(await api.convertMods(inst.id, convert)); setList(await api.rustMods(inst.id)) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }, [inst.id])
  useEffect(() => { void go() }, [go])
  const todo = list?.filter(m => !m.have && m.projectId && (m.verdict === 'works' || m.verdict === 'partly')) ?? []
  return <>
    <p>{fr`Les blocs, objets, textures et recettes d'un mod peuvent passer en Rust. Son code Java, non : ses machines, ses créatures et ses menus manquent.`}</p>
    {busy ? <div className="looking"><LoaderCircle className="spin" />{at?.total ? `${at.step} ${at.done} / ${at.total}` : at?.step || fr`Lecture de tes mods`}</div>
      : list && <ul className="verdicts">{list.map((m, i) => <li key={i}><span><strong>{m.title}</strong>{(m.blocks || m.items) && m.verdict !== 'no' ? <small>{[m.blocks ? fr`${m.blocks} blocs` : '', m.items ? fr`${m.items} objets` : ''].filter(Boolean).join(', ')}</small> : !m.projectId && <small>{fr`Il ne vient pas de Modrinth.`}</small>}</span><em className={m.verdict}>{m.have ? <><Check />{fr`Converti`}</> : VERDICT[m.verdict]}</em></li>)}</ul>}
    {failed.length > 0 && !busy && <p role="alert" className="error">{fr`Pas convertis : ${failed.join(', ')}`}</p>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions end"><button onClick={back}><ArrowLeft />{fr`Retour`}</button>{todo.length > 0 && <button className="primary" disabled={busy} onClick={() => go(todo.map(m => m.projectId!))}><FlaskConical />{todo.length > 1 ? fr`Convertir ${todo.length} mods` : fr`Convertir 1 mod`}</button>}</div>
  </>
}

/** Propose d'installer Horizon, ou de montrer où il est. */
function GetHorizon({ state, run, done }: Pick<Shared, 'run' | 'state'> & { done: () => Promise<unknown> }) {
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState('')
  const at = installing ? state.tasks.find(t => t.title === fr`Installation d'Horizon` && t.status === 'running') : undefined
  return <>
    <p><strong>{fr`Horizon n'est pas encore installé.`}</strong> {fr`Basalt peut le faire pour toi : il prend la version officielle et vérifie sa signature avant de l'installer.`}</p>
    {installing && <div className="looking"><LoaderCircle className="spin" />{at?.total ? `${at.step} ${at.done} / ${at.total}` : at?.step || fr`Installation d'Horizon…`}</div>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="actions end"><button className="link" disabled={installing} onClick={() => run(async () => { if (await api.chooseRust()) await done() })}>{fr`Il est rangé ailleurs`}</button><button className="primary" disabled={installing} onClick={async () => { setInstalling(true); setError(''); try { await api.installRust(); await done() } catch (e) { setError((e as Error).message) } setInstalling(false) }}><Download />{fr`Installer Horizon`}</button></div></>
}

/** Un mod .hmod que le joueur vient de déposer : il choisit l'instance et donne son accord. */
export function AddRustDialog({ file, first, run, state, close, done }: Pick<Shared, 'run' | 'state'> & { file: { path: string; mod: RustFile }; first?: string; close: () => void; done: (inst: Instance) => void }) {
  const { path, mod } = file
  const [id, setId] = useState(first ?? state.instances[0]?.id ?? '')
  const [found, setFound] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const look = useCallback(async () => { if (id) await run(async () => setFound((await api.rustInfo(id)).found)) }, [id, run])
  useEffect(() => { void look() }, [look])
  const inst = state.instances.find(i => i.id === id)
  return <Dialog title={fr`Ajouter un mod Rust`} close={close}><div className="transfer">
    <div><strong>{mod.name}</strong> <small>{mod.version}</small>{mod.description && <p className="soft">{mod.description}</p>}</div>
    {!inst ? <p>{fr`Crée d'abord une instance : le mod ira dedans.`}</p> : found === false ? <GetHorizon {...{ state, run }} done={look} /> : <>
      <label>{fr`Instance`}<select value={id} onChange={e => setId(e.target.value)}>{state.instances.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
      <small>{fr`Le mod marche seulement quand tu joues en Rust. L'instance normale ne change pas.`}</small>
      {mod.native && <div className="pack"><TriangleAlert /><span><strong>{fr`Ce mod a accès à ton ordinateur`}</strong><small>{fr`Il n'est pas isolé du reste de tes fichiers. En l'ajoutant, tu autorises Horizon à le compiler et à le lancer : accepte seulement ceux des personnes en qui tu as confiance.`}</small></span></div>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions end"><button onClick={close}>{fr`Ne pas l'ajouter`}</button><button className="primary" disabled={busy || !found} onClick={async () => { setBusy(true); setError(''); try { await api.addRustMod(id, path); if (!state.settings.rust) await api.saveSettings({ rust: true }); done(inst) } catch (e) { setError((e as Error).message) } setBusy(false) }}><FilePlus />{busy ? fr`Ajout…` : fr`Ajouter`}</button></div></>}
  </div></Dialog>
}

/** Lancement expérimental avec Horizon, le Minecraft refait en Rust. */
export function RustDialog({ inst, run, state, close, add }: Pick<Shared, 'run' | 'state'> & { inst: Instance; close: () => void; add: (file: { path: string; mod: RustFile }) => void }) {
  const [info, setInfo] = useState<RustInfo | null>(null)
  const [world, setWorld] = useState('')
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState(false)
  const [mods, setMods] = useState(false)
  const look = useCallback(async () => { setBusy(true); await run(async () => setInfo(await api.rustInfo(inst.id))); setBusy(false) }, [inst.id, run])
  useEffect(() => { void look() }, [look])
  const picked = info?.worlds.find(w => w.folder === world)
  const again = <button disabled={busy} onClick={look}>{busy ? <LoaderCircle className="spin" /> : <RefreshCw />}{fr`Vérifier à nouveau`}</button>
  const seeMods = inst.content.some(c => c.kind === 'mod' && c.enabled) && <button className="link" onClick={() => setMods(true)}>{fr`Que donnent mes mods ?`}</button>
  const files = info?.found && <div className="rustmods"><div className="line"><span>{fr`Mods Rust`}{!info.mods.length && <small>{fr`Ajoute ici les fichiers .hmod, faits pour Horizon.`}</small>}</span><button onClick={() => run(async () => { const f = await api.readRustMod(); if (f) add(f) })}><FilePlus />{fr`Ajouter`}</button></div>
    {info.mods.length > 0 && <ul className="verdicts">{info.mods.map(m => <li key={m.id}><span><strong>{m.name}</strong><small>{m.version}</small></span><button className="icon" disabled={busy} aria-label={fr`Retirer ${m.name}`} title={fr`Retirer`} onClick={() => run(async () => { await api.removeRustMod(inst.id, m.id); await look() })}><Trash2 /></button></li>)}</ul>}</div>
  if (mods) return <Dialog title={fr`Mes mods en Rust`} close={close}><div className="transfer"><Mods {...{ inst, state }} back={() => setMods(false)} /></div></Dialog>
  return <Dialog title={fr`Jouer en Rust`} close={close}><div className="transfer">
    <p>{fr`Horizon est un Minecraft refait en Rust par des passionnés. Il est gratuit, mais ni officiel ni garanti sans bug.`}</p>
    {!info ? busy ? <div className="looking"><LoaderCircle className="spin" />{fr`Recherche d'Horizon…`}</div> : <div className="actions end">{again}</div>
      : !info.found ? <GetHorizon {...{ state, run }} done={look} />
      : !info.account ? <>
        <p><strong>{fr`Connecte-toi d'abord dans Horizon.`}</strong> {fr`Il lui faut un compte Microsoft qui possède Minecraft. Basalt ne voit jamais ce compte.`}</p>
        {files}
        <div className="actions end">{seeMods}{again}<button className="primary" onClick={() => run(() => api.openRust())}><FolderOpen />{fr`Ouvrir Horizon`}</button></div></>
      : <>
        <label>{fr`Monde`}<select value={world} onChange={e => { setWorld(e.target.value); setFresh(false) }}><option value="">{fr`Aucun, aller au menu du jeu`}</option>{info.worlds.map(w => <option key={w.folder} value={w.folder}>{w.name}</option>)}</select></label>
        {picked && <small>{picked.copied && !fresh ? fr`Tu reprends la copie faite pour Horizon. Le monde d'origine n'est pas touché.` : fr`Basalt fait une copie du monde pour Horizon. L'original n'est jamais ouvert.`}</small>}
        {picked?.copied && <label className="line"><span>{fr`Repartir de mon monde actuel`}<small>{fr`Fait une nouvelle copie. L'ancienne reste dans Horizon.`}</small></span><input type="checkbox" className="switch" checked={fresh} onChange={e => setFresh(e.target.checked)} /></label>}
        {files}
        <ul className="points"><li>{fr`Tes mods Java ne marchent qu'une fois convertis, et rarement en entier.`}</li><li>{fr`Le premier lancement télécharge le jeu, ça peut être long.`}</li>{info.mods.some(m => m.native) && <li>{fr`Après un changement dans tes mods Rust, Horizon les compile. Ça peut durer quelques minutes.`}</li>}<li>{fr`Évite les serveurs où tu tiens à ton compte : leur anti-triche peut mal réagir.`}</li></ul>
        <div className="actions end">{seeMods}<small className="note">{fr`Compte : ${info.account}`}</small><button className="primary" onClick={() => { close(); void run(() => api.playRust(inst.id, world || undefined, fresh)) }}><FlaskConical />{fr`Jouer en Rust`}</button></div></>}
  </div></Dialog>
}
