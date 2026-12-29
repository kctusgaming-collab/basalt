import { Download, FolderInput, Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Instance, SearchHit } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { Empty, loaderName, PlayButton, type Shared } from './common'
import { ago, api, compact, playtime } from './lib'

export function InstanceCard({ inst, ...p }: Shared & { inst: Instance }) {
  return <li className="card">
    <button className="card-open" onClick={() => p.go({ page: 'instance', id: inst.id })} aria-label={`Ouvrir ${inst.name}`}>
      <span className="card-art"><Landscape seed={inst.id} />{inst.icon && <Emblem inst={inst} size={48} />}</span>
      <span className="card-text"><strong className="clip">{inst.name}</strong><small className="clip">{inst.mcVersion} · {loaderName(inst)}</small></span>
    </button>
    <PlayButton {...p} inst={inst} small />
  </li>
}

export function Home(p: Shared & { onCreate: () => void; onImport: () => void }) {
  const { state, go } = p
  const last = [...state.instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0]
  const others = state.instances.filter(i => i !== last)
  const [packs, setPacks] = useState<SearchHit[]>([])
  useEffect(() => { api.search({ kind: 'modpack', query: '', sort: 'downloads', offset: 0 }).then(r => setPacks(r.hits.slice(0, 6)), () => {}) }, [])
  const total = state.instances.reduce((s, i) => s + i.playSeconds, 0)
  return <>
    <section className="hero"><Landscape wide seed={last?.id ?? 'basalte'} />
      <div className="hero-text">{last
        ? <><div><h1 className="clip">{last.name}</h1><p>{last.mcVersion} · {loaderName(last)} · {last.lastPlayed ? `joué ${ago(last.lastPlayed)}` : 'jamais joué'}</p></div>
          <div className="actions"><button className="glass" onClick={() => go({ page: 'instance', id: last.id })}>Ouvrir</button><PlayButton {...p} inst={last} /></div></>
        : <><div><h1>Crée ta première instance</h1><p>Chacune garde sa version de Minecraft, ses mods et ses mondes.</p></div>
          <div className="actions"><button className="glass" onClick={p.onImport}><FolderInput />Importer</button><button className="primary" onClick={p.onCreate}><Plus />Nouvelle instance</button></div></>}</div>
    </section>
    {others.length > 0 && <section><div className="head"><h2>Tes autres instances</h2>{total >= 60 && <small>{playtime({ playSeconds: total, lastPlayed: 1 } as Instance)} au total</small>}</div>
      <ul className="cards">{others.slice(0, 4).map(i => <InstanceCard key={i.id} {...p} inst={i} />)}</ul></section>}
    {packs.length > 0 && <section><div className="head"><h2>Modpacks populaires</h2><button className="link" onClick={() => go({ page: 'discover', kind: 'modpack' })}>Tout voir</button></div>
      <ul className="picks">{packs.map(h => <li key={h.project_id}><button onClick={() => go({ page: 'discover', kind: 'modpack', open: h.project_id })}>
        {h.icon_url && <img src={h.icon_url} alt="" width={52} height={52} />}
        <span className="row-text"><strong className="clip">{h.title}</strong><small className="clip">{compact(h.downloads)} téléchargements</small></span></button></li>)}</ul></section>}
  </>
}

export function Library(p: Shared & { onCreate: () => void; onImport: () => void }) {
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<'recent' | 'name' | 'time'>('recent')
  const all = p.state.instances
  const list = all.filter(i => `${i.name} ${i.mcVersion}`.toLowerCase().includes(filter.toLowerCase()))
  if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'time') list.sort((a, b) => b.playSeconds - a.playSeconds)
  const importPack = () => p.run(async () => { const i = await api.importMrpack(); if (i) p.go({ page: 'instance', id: i.id }) })
  return <>
    <div className="head"><h1>Bibliothèque</h1><div className="actions">
      <button onClick={p.onImport}><FolderInput />Depuis un autre launcher</button>
      <button onClick={importPack}><Download />Importer un modpack</button>
      <button className="primary" onClick={p.onCreate}><Plus />Nouvelle instance</button></div></div>
    {!all.length ? <Empty title="Aucune instance"><p>Crée une instance, installe un modpack, ou dépose un fichier .mrpack ou un .zip de CurseForge dans cette fenêtre.</p></Empty> : <>
      <div className="toolbar"><div className="search"><Search /><input type="search" aria-label="Filtrer" placeholder="Filtrer les instances" value={filter} onChange={e => setFilter(e.target.value)} /></div>
        <select aria-label="Trier" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="recent">Dernière partie</option><option value="name">Nom</option><option value="time">Temps de jeu</option></select></div>
      {list.length ? <ul className="cards">{list.map(i => <InstanceCard key={i.id} {...p} inst={i} />)}</ul> : <Empty title="Aucune instance ne correspond" />}</>}
  </>
}
