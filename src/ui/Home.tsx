import { Download, FolderInput, Plus, Search, Star } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, SearchHit } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { arrange, useArrange } from './arrange'
import { Empty, loaderName, PlayButton, type Shared } from './common'
import { ago, api, compact, playtime } from './lib'
import { Sparkles } from 'lucide-react'
import { Help } from './Help'

export function InstanceCard({ inst, ...p }: Shared & { inst: Instance }) {
  return <li className="card" data-sort={inst.id} onContextMenu={e => p.menu(e, inst)}>
    <button className="card-open" onClick={() => p.go({ page: 'instance', id: inst.id })} aria-label={fr`Ouvrir ${inst.name}`}>
      <span className="card-art"><Landscape seed={inst.id} art={inst.art} />{inst.icon && <Emblem inst={inst} size={48} />}</span>
      <span className="card-text"><strong className="clip">{inst.name}</strong><small className="clip">{inst.mcVersion} · {loaderName(inst)}</small></span>
    </button>
    <button className="star" aria-pressed={!!inst.favorite} title={inst.favorite ? fr`Retirer des favoris` : fr`Mettre en favori`} aria-label={`${inst.favorite ? fr`Retirer des favoris` : fr`Mettre en favori`} : ${inst.name}`} onClick={() => p.run(() => api.updateInstance(inst.id, { favorite: !inst.favorite }))}><Star /></button>
    <PlayButton {...p} inst={inst} small />
  </li>
}

/** Cartes que l'on range en les faisant glisser. */
function Cards({ list, off, ...p }: Shared & { list: Instance[]; off?: boolean }) {
  const box = useRef<HTMLUListElement>(null), { list: shown, sorting } = useArrange(box, list, p, undefined, off)
  return <ul className="cards" ref={box} {...sorting}>{shown.map(i => <InstanceCard key={i.id} {...p} inst={i} />)}</ul>
}

export function Home(p: Shared & { onGuide: () => void; onCreate: () => void; onImport: () => void }) {
  const { state, go } = p
  const last = [...state.instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0]
  const others = arrange(state.instances.filter(i => i !== last), state.settings.order)
  const [packs, setPacks] = useState<SearchHit[]>([])
  useEffect(() => { api.search({ kind: 'modpack', query: '', sort: 'downloads', offset: 0 }).then(r => setPacks(r.hits.slice(0, 6)), () => {}) }, [])
  const total = state.instances.reduce((s, i) => s + i.playSeconds, 0)
  return <>
    <section className="hero"><Landscape wide seed={last?.id ?? 'basalte'} art={last?.art} />
      <div className="hero-text">{last
        ? <><div><h1 className="clip">{last.name}</h1><p>{last.mcVersion} · {loaderName(last)} · {last.lastPlayed ? fr`joué ${ago(last.lastPlayed)}` : fr`jamais joué`}</p></div>
          <div className="actions"><button className="glass" onClick={() => go({ page: 'instance', id: last.id })}>{fr`Ouvrir`}</button><PlayButton {...p} inst={last} /></div></>
        : <><div><h1>{fr`Bienvenue dans Basalt`}</h1><p>{fr`Dis comment tu veux jouer, Basalt prépare tout.`}</p></div>
          <div className="actions"><button className="glass" onClick={p.onImport}><FolderInput />{fr`Importer`}</button><button className="primary" onClick={p.onGuide}><Sparkles />{fr`C'est parti`}</button></div></>}</div>
    </section>
    {others.length > 0 && <section><div className="head"><h2>{fr`Tes autres instances`}</h2>{total >= 60 && <small>{playtime({ playSeconds: total, lastPlayed: 1 } as Instance)}{' '}{fr`au total`}</small>}</div>
      <Cards {...p} list={others.slice(0, 4)} /></section>}
    {packs.length > 0 && <section><div className="head"><h2>{fr`Modpacks populaires`}</h2><button className="link" onClick={() => go({ page: 'discover', kind: 'modpack' })}>{fr`Tout voir`}</button></div>
      <ul className="picks">{packs.map(h => <li key={h.project_id}><button onClick={() => go({ page: 'discover', kind: 'modpack', open: h.project_id })}>
        {h.icon_url && <img src={h.icon_url} alt="" width={52} height={52} />}
        <span className="row-text"><strong className="clip">{h.title}</strong><small className="clip">{compact(h.downloads)}{' '}{fr`téléchargements`}</small></span></button></li>)}</ul></section>}
  </>
}

export function Library(p: Shared & { onGuide: () => void; onCreate: () => void; onImport: () => void }) {
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<'mine' | 'recent' | 'name' | 'time'>('mine')
  const all = p.state.instances
  const list = all.filter(i => `${i.name} ${i.mcVersion} ${i.group ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
  if (sort === 'recent') list.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'time') list.sort((a, b) => b.playSeconds - a.playSeconds)
  const groups = [...new Set(list.map(i => i.group ?? ''))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
  const importPack = () => p.run(async () => { const i = await api.importMrpack(); if (i) p.go({ page: 'instance', id: i.id }) })
  return <>
    <div className="head"><h1 className="helped">{fr`Mes instances`}<Help word="instance" /></h1><div className="actions">
      <button onClick={p.onImport}><FolderInput />{fr`Depuis un autre launcher`}</button>
      <button onClick={importPack}><Download />{fr`Importer un modpack`}</button>
      <button className="primary" onClick={p.onCreate}><Plus />{fr`Nouvelle instance`}</button></div></div>
    {!all.length ? <Empty title={fr`Aucune instance`}><p>{fr`Crée une instance, installe un modpack, ou dépose un fichier .mrpack ou un .zip de CurseForge dans cette fenêtre.`}</p><button className="primary" onClick={p.onGuide}><Sparkles />{fr`C'est parti`}</button></Empty> : <>
      <div className="toolbar"><div className="search"><Search /><input type="search" aria-label={fr`Filtrer`} placeholder={fr`Filtrer les instances`} value={filter} onChange={e => setFilter(e.target.value)} /></div>
        <select aria-label={fr`Trier`} value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="mine">{p.state.settings.order ? fr`Mon ordre` : fr`Favorites d'abord`}</option><option value="recent">{fr`Dernière partie`}</option><option value="name">{fr`Nom`}</option><option value="time">{fr`Temps de jeu`}</option></select></div>
      {list.length ? groups.map(g => <section key={g}>{groups.length > 1 && <h2>{g || fr`Sans groupe`}</h2>}<Cards {...p} off={sort !== 'mine'} list={(sort === 'mine' ? arrange(list, p.state.settings.order) : list).filter(i => (i.group ?? '') === g)} /></section>) : <Empty title={fr`Aucune instance ne correspond`} />}</>}
  </>
}
