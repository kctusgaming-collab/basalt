import { Archive, Play, Search, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { OwnedWorld } from '../shared/types'
import { Emblem } from './Columns'
import { Dialog, Empty, type Shared } from './common'
import { ago, api, canQuickPlay, fileSize } from './lib'

type Sort = 'played' | 'size' | 'name' | 'saved'
const ORDER: Record<Sort, (a: OwnedWorld, b: OwnedWorld) => number> = {
  played: (a, b) => b.modified - a.modified, size: (a, b) => b.size - a.size, name: (a, b) => a.name.localeCompare(b.name),
  // Les mondes jamais sauvegardés d'abord.
  saved: (a, b) => (a.saved ?? 0) - (b.saved ?? 0),
}

/** Les mondes de toutes les instances et de tous les serveurs. */
export function WorldsPage({ state, run, say, go, play }: Shared) {
  const [worlds, setWorlds] = useState<OwnedWorld[] | null>(null)
  const [text, setText] = useState('')
  const [only, setOnly] = useState('')
  const [sort, setSort] = useState<Sort>('played')
  const [removing, setRemoving] = useState<OwnedWorld | null>(null)
  const [busy, setBusy] = useState('')
  const all = [...state.instances, ...state.hosts]
  const key = JSON.stringify([all.map(i => i.id), state.running])
  const reload = useCallback(() => run(async () => setWorlds(await api.allWorlds())), [key, run])
  useEffect(() => { void reload(); addEventListener('focus', reload); return () => removeEventListener('focus', reload) }, [reload])
  const act = async (w: OwnedWorld, fn: () => Promise<unknown>, done: string) => { setBusy(w.owner + w.folder); await run(async () => { await fn(); await reload(); say(done) }); setBusy('') }
  if (!worlds) return <><div className="head"><h1>{fr`Mes mondes`}</h1></div><p className="note">{fr`Chargement…`}</p></>
  const owners = all.filter(i => worlds.some(w => w.owner === i.id)), word = text.trim().toLowerCase()
  const shown = worlds.filter(w => (!owners.some(i => i.id === only) || w.owner === only) && (!word || `${w.name} ${w.folder}`.toLowerCase().includes(word))).sort(ORDER[sort])
  const total = worlds.reduce((s, w) => s + w.size, 0)
  return <><div className="head"><div><h1>{fr`Mes mondes`}</h1>{worlds.length > 0 && <p>{worlds.length > 1 ? fr`${worlds.length} mondes, ${fileSize(total)} en tout` : fr`1 monde, ${fileSize(total)}`}</p>}</div></div>
    {!worlds.length ? <Empty title={fr`Aucun monde`}><p>{fr`Les mondes solo que tu crées dans Minecraft apparaîtront ici, avec leurs sauvegardes.`}</p></Empty> : <>
      <div className="toolbar"><div className="search"><Search /><input type="search" aria-label={fr`Chercher un monde`} placeholder={fr`Chercher un monde`} value={text} onChange={e => setText(e.target.value)} /></div>
        {owners.length > 1 && <select aria-label={fr`Instance`} value={only} onChange={e => setOnly(e.target.value)}><option value="">{fr`Toutes les instances`}</option>{owners.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>}
        <select aria-label={fr`Trier`} value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="played">{fr`Joués récemment`}</option><option value="size">{fr`Les plus gros`}</option><option value="saved">{fr`À sauvegarder d'abord`}</option><option value="name">{fr`Par nom`}</option></select></div>
      {!shown.length ? <Empty title={fr`Aucun résultat`}><p>{fr`Aucun monde ne porte ce nom.`}</p></Empty> : <ul className="rows worlds">{shown.map(w => {
        const inst = all.find(i => i.id === w.owner), id = w.owner + w.folder
        if (!inst) return null
        const live = !inst.host && state.running.includes(inst.id), late = !w.saved || w.saved < w.modified
        return <li key={id}><button className="row-main" title={fr`Voir ses sauvegardes`} onClick={() => go(inst.host ? { page: 'host', id: inst.id, tab: 'worlds' } : { page: 'instance', id: inst.id, tab: 'worlds' })}>{w.icon ? <img src={w.icon} alt="" width={64} height={64} /> : <Emblem inst={{ id: w.folder }} size={64} />}
          <span className="row-text"><strong className="clip">{w.name}</strong><small className="clip">{inst.host ? fr`Serveur ${inst.name}` : inst.name} · {inst.mcVersion} · {fileSize(w.size)}</small>
            <small className="clip">{fr`Joué`}{' '}{ago(w.modified)} · <span data-warn={late || undefined}>{!w.saved ? fr`Jamais sauvegardé` : late ? fr`Sauvegardé ${ago(w.saved)}, joué depuis` : fr`Sauvegardé ${ago(w.saved)}`}</span></small></span></button>
          {!inst.host && canQuickPlay(inst.mcVersion) && !!state.account && <button disabled={live} onClick={() => play(inst, w.folder)}><Play />{fr`Jouer`}</button>}
          <button disabled={live || !!busy} title={live ? fr`Ferme d'abord le jeu` : undefined} onClick={() => act(w, () => api.backupWorld(inst.id, w.folder), fr`${w.name} est sauvegardé`)}><Archive />{busy === id ? fr`Sauvegarde…` : fr`Sauvegarder`}</button>
          {!inst.host && <button className="icon" disabled={live || !!busy} aria-label={fr`Supprimer ${w.name}`} title={fr`Supprimer`} onClick={() => setRemoving(w)}><Trash2 /></button>}</li>
      })}</ul>}</>}
    {removing && <Dialog title={fr`Supprimer « ${removing.name} » ?`} close={() => setRemoving(null)}><p>{removing.copies ? fr`Le monde ira dans la corbeille de ton ordinateur. Ses sauvegardes restent dans son instance.` : fr`Le monde ira dans la corbeille de ton ordinateur. Il n'a aucune sauvegarde.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>{fr`Garder`}</button><button className="danger" onClick={() => { const w = removing; setRemoving(null); void act(w, () => api.deleteWorld(w.owner, w.folder), fr`${w.name} est dans la corbeille`) }}>{fr`Supprimer`}</button></div></Dialog>}
  </>
}
