import { ArrowLeft, Check, Download, LoaderCircle, Package, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, ListCheck, ListItem, ModList } from '../shared/types'
import { Dialog, Empty, KIND_ONE, loaderName, type Shared } from './common'
import { api } from './lib'

const count = (n: number) => n > 1 ? fr`${n} éléments` : n ? fr`1 élément` : fr`Vide`
const Icon = ({ i, size }: { i: ListItem; size: number }) => i.icon ? <img src={i.icon} alt="" width={size} height={size} loading="lazy" /> : <span className="noicon" style={{ width: size, height: size }}><Package /></span>

/** Met un ou plusieurs mods dans une liste, existante ou nouvelle. */
export function SaveToList({ lists, items, say, suggest = '', close }: { lists: ModList[]; items: ListItem[]; suggest?: string; close: () => void } & Pick<Shared, 'say'>) {
  const [name, setName] = useState(suggest)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const one = items.length === 1 ? items[0] : undefined
  // Une erreur s'affiche ici : ailleurs, elle serait cachée derrière la fenêtre.
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e as Error).message) } setBusy(false) }
  const put = (l: ModList) => act(async () => {
    const has = (i: ListItem) => l.items.some(x => x.projectId === i.projectId)
    if (one && has(one)) return void await api.saveList({ id: l.id, items: l.items.filter(x => x.projectId !== one.projectId) })
    const fresh = items.filter(i => !has(i))
    await api.saveList({ id: l.id, items: [...l.items, ...fresh] })
    if (!one) { say(fresh.length ? fr`${count(fresh.length)} de plus dans « ${l.name} »` : fr`Tout était déjà dans « ${l.name} »`); close() }
  })
  const create = (e: FormEvent) => { e.preventDefault(); void act(async () => { const l = await api.saveList({ name, items }); say(fr`Liste « ${l.name} » créée`); close() }) }
  return <Dialog title={one ? fr`Où mettre ${one.title} ?` : fr`Garder ${count(items.length)} dans une liste`} close={close}>
    {lists.length > 0 && <div className="pick-list">{lists.map(l => { const on = !!one && l.items.some(x => x.projectId === one.projectId); return <button key={l.id} aria-pressed={one ? on : undefined} disabled={busy} onClick={() => put(l)}>{on ? <Check /> : <Plus />}<span className="row-text"><strong className="clip">{l.name}</strong><small>{count(l.items.length)}</small></span></button> })}</div>}
    <form className="new-list" onSubmit={create}><input aria-label={fr`Nom de la nouvelle liste`} placeholder={fr`Nouvelle liste`} value={name} maxLength={60} onChange={e => setName(e.target.value)} /><button className="primary" disabled={busy || !name.trim()}><Plus />{fr`Créer`}</button></form>
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>
}

/** Regarde ce qui existe pour l'instance, puis l'ajoute. */
function Apply({ list, inst, say, close }: { list: ModList; inst: Instance; close: () => void } & Pick<Shared, 'say'>) {
  const [check, setCheck] = useState<ListCheck | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.installList>> | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => { let alive = true; setCheck(null); setError(''); api.checkList(list.id, inst.id).then(c => { if (alive) setCheck(c) }, e => { if (alive) setError((e as Error).message) }); return () => { alive = false } }, [list.id, inst.id, turn])
  const names = (l: { title: string }[]) => l.map(i => i.title).join(', ')
  const add = async () => {
    setBusy(true)
    try {
      const r = await api.installList(inst.id, check!.ready)
      if (!r.manual.length && !r.failed.length) { say(fr`« ${list.name} » est dans ${inst.name}`); close(); return }
      setResult(r)
    } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const where = `Minecraft ${inst.mcVersion} · ${loaderName(inst)}`
  return <Dialog title={fr`Ajouter « ${list.name} » à ${inst.name}`} close={close} steady><div className="list-check">
    {error ? <p className="error" role="alert">{error}</p>
      : result ? <>{result.added.length > 0 && <p><strong>{fr`Ajoutés`}</strong>{result.added.join(', ')}</p>}
          {result.manual.length > 0 && <p><strong>{fr`À télécharger sur CurseForge`}</strong>{fr`${result.manual.join(', ')}. Les liens sont sur la page de l'instance.`}</p>}
          {result.failed.map(f => <p key={f.title}><strong>{fr`${f.title} n'a pas pu être ajouté`}</strong>{f.why}</p>)}</>
      : !check ? <p className="wait"><LoaderCircle className="spin" />{fr`Recherche des bonnes versions…`}</p>
      : <>{check.ready.length > 0 && <p data-good><strong>{check.ready.length > 1 ? fr`${check.ready.length} prêts à ajouter` : fr`1 prêt à ajouter`}</strong>{names(check.ready)}</p>}
          {check.have.length > 0 && <p><strong>{fr`Déjà installés`}</strong>{names(check.have)}</p>}
          {check.missing.length > 0 && <p data-bad><strong>{fr`N'existent pas pour ${where}`}</strong>{names(check.missing)}</p>}
          {check.failed.length > 0 && <p data-bad><strong>{fr`Le site n'a pas répondu`}</strong>{names(check.failed)}{' '}<button className="link" disabled={busy} onClick={() => setTurn(t => t + 1)}>{fr`Réessayer`}</button></p>}</>}</div>
    <div className="actions end">{result || error || (check && !check.ready.length) ? <button className="primary" onClick={close}>{fr`Fermer`}</button>
      : <button className="primary" disabled={!check || busy} onClick={add}>{busy ? <LoaderCircle className="spin" /> : <Download />}{busy ? fr`Installation…` : check ? check.ready.length > 1 ? fr`Ajouter les ${check.ready.length}` : fr`Ajouter` : fr`Ajouter`}</button>}</div>
  </Dialog>
}

/** Onglet « Mes listes » d'Ajouter des mods. */
export function ListsTab({ state, inst, run, say, show }: Pick<Shared, 'state' | 'run' | 'say'> & { inst?: Instance; show: (i: ListItem) => void }) {
  const [openId, setOpenId] = useState('')
  const [adding, setAdding] = useState<ModList | null>(null)
  const [naming, setNaming] = useState<ModList | 'new' | null>(null)
  const [removing, setRemoving] = useState<ModList | null>(null)
  const { lists } = state, open = lists.find(l => l.id === openId), live = !!inst && state.running.includes(inst.id)
  const create = <button className={lists.length ? undefined : 'primary'} onClick={() => setNaming('new')}><Plus />{fr`Nouvelle liste`}</button>
  const add = (l: ModList) => <button className="primary" disabled={!inst || live || !l.items.length} title={live ? fr`Ferme d'abord le jeu` : !inst ? fr`Crée d'abord une instance` : undefined} onClick={() => setAdding(l)}><Download />{fr`Tout ajouter`}</button>
  return <>
    {open ? <><button className="link back" onClick={() => setOpenId('')}><ArrowLeft />{fr`Mes listes`}</button>
      <div className="head"><h2>{open.name}</h2><div className="actions"><button className="icon" aria-label={fr`Renommer`} title={fr`Renommer`} onClick={() => setNaming(open)}><Pencil /></button><button className="icon" aria-label={fr`Supprimer la liste`} title={fr`Supprimer la liste`} onClick={() => setRemoving(open)}><Trash2 /></button>{add(open)}</div></div>
      {open.items.length ? <ul className="rows compact">{open.items.map(i => <li key={i.projectId}><button className="row-main" disabled={i.projectId.startsWith('own:')} onClick={() => show(i)}><Icon i={i} size={40} /><span className="row-text"><strong className="clip">{i.title}</strong><small>{KIND_ONE[i.kind]}{i.projectId.startsWith('cf:') && ' · CurseForge'}</small></span></button>
          <button className="icon" aria-label={fr`Retirer ${i.title} de la liste`} title={fr`Retirer de la liste`} onClick={() => run(() => api.saveList({ id: open.id, items: open.items.filter(x => x !== i) }))}><X /></button></li>)}</ul>
        : <Empty title={fr`Cette liste est vide`}><p>{fr`Dans Mods, clique sur l'icône de liste à côté d'un mod pour le mettre ici.`}</p></Empty>}</>
      : lists.length ? <><ul className="rows">{lists.map(l => <li key={l.id}><button className="row-main" onClick={() => setOpenId(l.id)}><span className="list-icons">{l.items.slice(0, 4).map(i => <Icon key={i.projectId} i={i} size={26} />)}</span><span className="row-text"><strong className="clip">{l.name}</strong><small className="clip">{l.items.length ? `${count(l.items.length)} · ${l.items.slice(0, 6).map(i => i.title).join(', ')}` : count(0)}</small></span></button>{add(l)}</li>)}</ul><div className="actions">{create}</div></>
      : <Empty title={fr`Aucune liste`}><p>{fr`Garde tes mods préférés dans une liste, puis ajoute-les d'un coup à n'importe quelle instance. Tu peux aussi partir des mods d'une instance, depuis sa page.`}</p>{create}</Empty>}
    {adding && inst && <Apply list={adding} inst={inst} say={say} close={() => setAdding(null)} />}
    {naming && <Name list={naming === 'new' ? undefined : naming} close={() => setNaming(null)} done={l => { if (naming === 'new') setOpenId(l.id) }} />}
    {removing && <Dialog title={fr`Supprimer la liste « ${removing.name} » ?`} close={() => setRemoving(null)}><p>{fr`Les mods déjà installés dans tes instances restent en place.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>{fr`Garder`}</button><button className="danger" onClick={() => { const l = removing; setRemoving(null); setOpenId(''); void run(() => api.deleteList(l.id)) }}>{fr`Supprimer`}</button></div></Dialog>}
  </>
}

function Name({ list, close, done }: { list?: ModList; close: () => void; done: (l: ModList) => void }) {
  const [name, setName] = useState(list?.name ?? '')
  const [error, setError] = useState('')
  const save = async (e: FormEvent) => { e.preventDefault(); try { done(await api.saveList({ id: list?.id, name })); close() } catch (e) { setError((e as Error).message) } }
  return <Dialog title={list ? fr`Renommer la liste` : fr`Nouvelle liste`} close={close}><form onSubmit={save}><label>{fr`Nom`}<input autoFocus value={name} maxLength={60} placeholder={fr`Mes indispensables`} onChange={e => setName(e.target.value)} /></label>{error && <p className="error" role="alert">{error}</p>}
    <div className="actions end"><button className="primary" disabled={!name.trim()}>{list ? fr`Enregistrer` : fr`Créer`}</button></div></form></Dialog>
}
