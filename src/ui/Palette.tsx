import { Earth, ChartColumn, Puzzle, FolderInput, House, Image, LayoutGrid, Package, Play, Plus, Search, Server as Rack, Settings as Gear, Settings2, Shirt } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { SearchHit, Server } from '../shared/types'
import { Emblem } from './Columns'
import { loaderName, type Shared, type View } from './common'
import { api, compact } from './lib'
import { fit } from './Servers'

interface Item { key: string; group: string; icon: ReactNode; title: string; note?: string; act: () => void }
export const shortcut = (platform: string) => platform === 'darwin' ? '⌘K' : 'Ctrl K'
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** Tous les mots tapés doivent s'y trouver ; un titre qui commence pareil passe devant. */
const score = (text: string, q: string) => { const t = plain(text), words = plain(q).split(/\s+/).filter(Boolean); return words.every(w => t.includes(w)) ? t.startsWith(words[0] ?? '') ? 2 : 1 : 0 }

/** Recherche rapide : instances, serveurs, pages et mods, au clavier. */
export function Palette({ close, onCreate, onImport, target, ...p }: Shared & { close: () => void; onCreate: () => void; onImport: () => void; target?: string }) {
  const { state, go, play } = p, ref = useRef<HTMLDialogElement>(null), list = useRef<HTMLUListElement>(null)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [servers, setServers] = useState<Server[]>([])
  const [found, setFound] = useState<{ q: string; hits: SearchHit[] }>({ q: '', hits: [] })
  useEffect(() => { ref.current!.showModal(); api.servers().then(setServers, () => {}) }, [])
  const text = q.trim(), into = state.instances.find(i => i.id === target)
  useEffect(() => {
    if (text.length < 2) return
    let alive = true
    const t = setTimeout(() => api.search({ kind: 'mod', query: text, sort: 'relevance', offset: 0, mcVersion: into?.mcVersion, loader: into && into.loader !== 'vanilla' ? into.loader : undefined })
      .then(r => { if (alive) setFound({ q: text, hits: r.hits.slice(0, 5) }) }, () => { if (alive) setFound({ q: text, hits: [] }) }), 250)
    return () => { alive = false; clearTimeout(t) }
  }, [text, into?.id])

  const page = (view: View, title: string, icon: ReactNode): Item => ({ key: `p${title}`, group: fr`Pages`, icon, title, act: () => go(view) })
  const recent = [...state.instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
  const all: Item[] = [
    ...recent.filter(i => !state.running.includes(i.id)).map((i): Item => ({ key: `j${i.id}`, group: fr`Jouer`, icon: <Emblem inst={i} size={30} />, title: i.name, note: `${loaderName(i)} ${i.mcVersion}`, act: () => play(i) })),
    ...servers.flatMap((s): Item[] => { const i = fit(s, state.instances); return i ? [{ key: `s${s.id}`, group: fr`Rejoindre`, icon: <Rack />, title: s.name, note: fr`avec ${i.name}`, act: () => play(i, undefined, s.address) }] : [] }),
    ...recent.map((i): Item => ({ key: `g${i.id}`, group: fr`Gérer`, icon: <Settings2 />, title: i.name, note: `${loaderName(i)} ${i.mcVersion}`, act: () => go({ page: 'instance', id: i.id }) })),
    ...state.hosts.map((h): Item => ({ key: `h${h.id}`, group: fr`Tes serveurs`, icon: <Emblem inst={h} size={30} />, title: h.name, note: `${loaderName(h)} ${h.mcVersion}`, act: () => go({ page: 'host', id: h.id }) })),
    page({ page: 'home' }, fr`Accueil`, <House />), page({ page: 'library' }, fr`Mes instances`, <LayoutGrid />), page({ page: 'discover' }, fr`Ajouter des mods`, <Puzzle />), page({ page: 'servers' }, fr`Serveurs`, <Rack />),
    page({ page: 'projects' }, fr`Mods perso`, <Package />), page({ page: 'worlds' }, fr`Mes mondes`, <Earth />), page({ page: 'shots' }, fr`Captures`, <Image />), page({ page: 'skins' }, fr`Skins`, <Shirt />), page({ page: 'stats' }, fr`Statistiques`, <ChartColumn />), page({ page: 'settings' }, fr`Réglages`, <Gear />),
    { key: 'new', group: fr`Actions`, icon: <Plus />, title: fr`Nouvelle instance`, act: onCreate }, { key: 'import', group: fr`Actions`, icon: <FolderInput />, title: fr`Importer depuis un autre launcher`, act: onImport },
  ]
  const groups = [...new Set(all.map(i => i.group))]
  const items = text ? groups.flatMap(g => all.filter(i => i.group === g && score(`${i.title} ${i.note ?? ''}`, text)).sort((a, b) => score(b.title, text) - score(a.title, text)).slice(0, 6))
    // Sans rien taper : de quoi repartir jouer tout de suite.
    : groups.filter(g => g !== fr`Gérer`).flatMap(g => all.filter(i => i.group === g).slice(0, g === fr`Pages` ? 9 : 4))
  if (text.length >= 2) {
    for (const h of found.hits) items.push({ key: `m${h.project_id}`, group: fr`Mods`, icon: h.icon_url ? <img src={h.icon_url} alt="" width={30} height={30} /> : <Package />, title: h.title, note: `${compact(h.downloads)} ${fr`téléchargements`}`, act: () => go({ page: 'discover', target, kind: 'mod', open: h.project_id }) })
    items.push({ key: 'more', group: fr`Mods`, icon: <Search />, title: fr`Chercher « ${text} » parmi les mods`, act: () => go({ page: 'discover', target, kind: 'mod', query: text }) })
  }
  const now = Math.min(at, items.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [now, q])
  const choose = (i?: Item) => { if (!i) return; ref.current?.close(); i.act() }
  const keys = (e: KeyboardEvent) => {
    const to = e.key === 'ArrowDown' ? now + 1 : e.key === 'ArrowUp' ? now - 1 : undefined
    if (to !== undefined && items.length) { e.preventDefault(); setAt((to + items.length) % items.length) }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(items[now]) }
  }
  return <dialog className="palette" ref={ref} onClose={close} aria-label={fr`Recherche rapide`} onClick={e => { if (e.target === ref.current) ref.current?.close() }}>
    <div className="palette-in"><Search /><input autoFocus role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={items[now] && `pal-${now}`} aria-label={fr`Recherche rapide`} placeholder={fr`Une instance, un serveur, une page, un mod…`} value={q} spellCheck={false} onChange={e => { setQ(e.target.value); setAt(0) }} onKeyDown={keys} /><kbd>{fr`Échap`}</kbd></div>
    <ul id="palette-list" role="listbox" ref={list}>{items.map((i, n) => <li key={i.key} role="presentation">{i.group !== items[n - 1]?.group && <h3>{i.group}</h3>}
      <button id={`pal-${n}`} role="option" tabIndex={-1} aria-selected={n === now} onPointerMove={() => { if (n !== now) setAt(n) }} onClick={() => choose(i)}><span className="pal-icon">{i.icon}</span><span className="clip">{i.title}</span>{i.note && <small className="clip">{i.note}</small>}{(i.group === fr`Jouer` || i.group === fr`Rejoindre`) && <Play className="pal-play" />}</button></li>)}</ul>
  </dialog>
}
