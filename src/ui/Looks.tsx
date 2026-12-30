import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, FolderInput, FolderOpen, Globe, Image, Package, Plus, Search, Sparkles, Star } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, Settings } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { arrange, useArrange } from './arrange'
import { Empty, loaderName, PlayButton, type Shared, type Tab, type View } from './common'
import { HexFace } from './HexEditor'
import { InstancePage } from './Instance'
import { ago, api, playtime } from './lib'
import { Help } from './Help'

export type Look = Settings['look']
export interface HomeProps extends Shared { onCreate: () => void; onGuide: () => void; onImport: () => void; picked?: Instance; pick: (id: string) => void }

const mods = (i: Instance) => { const n = i.content.filter(c => c.kind === 'mod').length; return n > 1 ? fr`${n} mods` : n ? fr`1 mod` : fr`Aucun mod` }
const played = (i: Instance) => i.lastPlayed ? fr`joué ${ago(i.lastPlayed)}` : fr`jamais joué`

const Start = ({ onGuide, onImport }: HomeProps) => <><div className="intro"><h1>{fr`Bienvenue dans Basalt`}</h1><p>{fr`Dis comment tu veux jouer, Basalt prépare tout.`}</p></div>
  <div className="actions"><button className="glass" onClick={onImport}><FolderInput />{fr`Importer`}</button><button className="primary" onClick={onGuide}><Sparkles />{fr`C'est parti`}</button></div></>

const short = (s: number) => s >= 3600 ? fr`${Math.floor(s / 3600)} h` : s >= 60 ? fr`${Math.floor(s / 60)} min` : '–'

/** Le décor de l'instance choisie remplit la fenêtre, les autres attendent en bas. */
export function Panorama({ view, manage, ...p }: HomeProps & { view: View; manage: (id?: string) => void }) {
  const { state, picked: i, pick, go } = p
  const box = useRef<HTMLDivElement>(null), sheet = useRef<HTMLElement>(null), dock = useRef<HTMLUListElement>(null)
  // La gestion ne se charge que si le joueur descend, pas à chaque instance regardée.
  const [near, setNear] = useState(false)
  const first = useRef(true)
  useEffect(() => { dock.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return () => manage() }, [])
  useEffect(() => { if (first.current) first.current = false; else box.current!.scrollTo({ top: 0, behavior: 'smooth' }) }, [view])
  useEffect(() => { if (!box.current!.scrollTop) setNear(false) }, [i?.id])
  const scrolled = () => {
    const { scrollTop, clientHeight } = box.current!
    if (scrollTop > 0) setNear(true)
    manage(i && scrollTop > clientHeight / 2 ? i.id : undefined)
  }
  const { list, sorting } = useArrange(dock, arrange(state.instances, state.settings.order), p, 'x')
  const down = () => { setNear(true); sheet.current!.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
  return <div className="panorama" ref={box} onScroll={scrolled}>
    <div className="front" data-alone={!i || undefined}><div className="stage">{!i ? <Start {...p} /> : <><div className="intro"><h1>{i.name}</h1><p>Minecraft {i.mcVersion} · {loaderName(i)} · {mods(i)} · {playtime(i)}</p></div>
      <div className="actions"><button className="glass" onClick={down}>{fr`Gérer`}<ChevronDown /></button><PlayButton {...p} inst={i} /></div></>}</div>
    {i && <ul className="dock" ref={dock} {...sorting}>{list.map(x => <li key={x.id} data-sort={x.id} onContextMenu={e => p.menu(e, x)}><button aria-pressed={x === i} onClick={() => pick(x.id)} onDoubleClick={down}>
      <span className="tile"><Landscape seed={x.id} art={x.art} />{x.icon && <Emblem inst={x} size={38} />}{state.running.includes(x.id) && <i className="live" title={fr`En cours`} />}</span><span className="clip">{x.name}</span></button></li>)}
      <li><button className="add" onClick={p.onCreate}><span className="tile"><Plus /></span><span className="clip">{fr`Nouvelle instance`}</span></button></li></ul>}</div>
    {i && <section className="sheet" ref={sheet} aria-label={fr`Gérer l'instance`}>{near && <InstancePage key={i.id} {...p} go={go} inst={i} view={NO_TAB} sheet />}</section>}
  </div>
}
const NO_TAB = {}

type Key = 'name' | 'version' | 'loader' | 'mods' | 'time' | 'last'
const SORTS: Record<Key, (a: Instance, b: Instance) => number> = {
  name: (a, b) => a.name.localeCompare(b.name), version: (a, b) => a.mcVersion.localeCompare(b.mcVersion, 'en', { numeric: true }), loader: (a, b) => loaderName(a).localeCompare(loaderName(b)),
  mods: (a, b) => a.content.filter(c => c.kind === 'mod').length - b.content.filter(c => c.kind === 'mod').length, time: (a, b) => a.playSeconds - b.playSeconds, last: (a, b) => (a.lastPlayed ?? 0) - (b.lastPlayed ?? 0),
}
const COLUMNS: [Key, string][] = [['name', fr`Nom`], ['version', fr`Version`], ['loader', fr`Loader`], ['mods', fr`Mods`], ['time', fr`Temps`], ['last', fr`Dernière partie`]]

/** Toutes les instances dans un tableau, et le détail de celle choisie à droite. */
export function Atelier(p: HomeProps) {
  const { state, picked, pick, go, run } = p
  const [text, setText] = useState('')
  const [only, setOnly] = useState('')
  const [sort, setSort] = useState<{ key: Key; down: boolean } | null>(null)
  const groups = [...new Set(state.instances.map(i => i.group).filter(g => g !== undefined && g !== ''))] as string[]
  const chips: [string, string][] = [['', fr`Toutes`], ['*mods', fr`Avec mods`], ['*star', fr`Favorites`], ...groups.map((g): [string, string] => [g, g])]
  const table = useRef<HTMLTableSectionElement>(null)
  const found = arrange(state.instances, state.settings.order).filter(i => `${i.name} ${i.mcVersion} ${i.group ?? ''}`.toLowerCase().includes(text.toLowerCase()) && (!only || (only === '*mods' ? i.loader !== 'vanilla' : only === '*star' ? i.favorite : i.group === only)))
  if (sort) found.sort((a, b) => SORTS[sort.key](a, b) * (sort.down ? -1 : 1))
  const { list, sorting } = useArrange(table, found, p, 'y', !!sort)
  // Un clic trie, le suivant inverse, le troisième rend l'ordre du joueur.
  const flip = (key: Key) => setSort(s => { const down = key === 'time' || key === 'last' || key === 'mods'; return s?.key !== key ? { key, down } : s.down === down ? { key, down: !down } : null })
  const importPack = () => run(async () => { const i = await api.importMrpack(); if (i) go({ page: 'instance', id: i.id }) })
  return <div className="atelier"><div className="desk">
    <div className="head"><h1 className="helped">{fr`Mes instances`}<Help word="instance" /></h1><div className="actions"><button onClick={p.onImport}><FolderInput />{fr`Depuis un autre launcher`}</button><button onClick={importPack}><Download />{fr`Importer un modpack`}</button><button className="primary" onClick={p.onCreate}><Plus />{fr`Nouvelle instance`}</button></div></div>
    {!state.instances.length ? <Empty title={fr`Aucune instance`}><p>{fr`Crée une instance, installe un modpack, ou dépose un fichier .mrpack ou un .zip de CurseForge dans cette fenêtre.`}</p><button className="primary" onClick={p.onGuide}><Sparkles />{fr`C'est parti`}</button></Empty> : <>
      <div className="toolbar"><div className="search"><Search /><input type="search" aria-label={fr`Filtrer`} placeholder={fr`Filtrer les instances`} value={text} onChange={e => setText(e.target.value)} /></div></div>
      <div className="chips">{chips.map(([k, l]) => <button key={k} aria-pressed={only === k} onClick={() => setOnly(k)}>{l}</button>)}</div>
      {!list.length ? <Empty title={fr`Aucune instance ne correspond`} /> : <table><thead><tr>{COLUMNS.map(([k, l]) => <th key={k} aria-sort={sort?.key !== k ? undefined : sort.down ? 'descending' : 'ascending'}><button onClick={() => flip(k)}>{l}{sort?.key === k && (sort.down ? <ArrowDown /> : <ArrowUp />)}</button></th>)}</tr></thead>
        <tbody ref={table} {...sorting}>{list.map(i => <tr key={i.id} data-sort={i.id} onContextMenu={e => { pick(i.id); p.menu(e, i) }} data-on={i === picked || undefined} onClick={() => pick(i.id)} onDoubleClick={() => go({ page: 'instance', id: i.id })}>
          <td><button aria-pressed={i === picked}><Emblem inst={i} size={38} /><strong className="clip">{i.name}</strong>{i.favorite && <Star className="fav" />}{state.running.includes(i.id) && <i className="live" title={fr`En cours`} />}</button></td>
          <td>{i.mcVersion}</td><td>{loaderName(i)}</td><td>{mods(i)}</td><td>{short(i.playSeconds)}</td><td>{i.lastPlayed ? ago(i.lastPlayed) : fr`Jamais`}</td></tr>)}</tbody></table>}</>}
  </div>{picked && <Inspector key={picked.id} {...p} inst={picked} />}</div>
}

function Inspector({ inst, ...p }: HomeProps & { inst: Instance }) {
  const { go, run, state } = p, live = state.running.includes(inst.id)
  const [seen, setSeen] = useState<{ worlds: number; saved?: number; shots: number; last?: number } | null>(null)
  useEffect(() => {
    let alive = true
    Promise.all([api.worlds(inst.id), api.screenshots(inst.id)]).then(([w, s]) => { if (alive) setSeen({ worlds: w.worlds.length, saved: w.backups[0] && Math.max(...w.backups.map(b => b.created)), shots: s.length, last: s[0] && Math.max(...s.map(x => x.taken)) }) }, () => {})
    return () => { alive = false }
  }, [inst.id, live])
  const line = (icon: ReactNode, title: string, note: string, tab: Tab) => <li><button onClick={() => go({ page: 'instance', id: inst.id, tab })}>{icon}<span className="row-text"><strong>{title}</strong><small>{note}</small></span><ChevronRight /></button></li>
  return <aside className="inspector" aria-label={inst.name}>
    <span className="view"><Landscape seed={inst.id} art={inst.art} />{inst.icon && <Emblem inst={inst} size={52} />}</span>
    <div><h2>{inst.name}</h2><p>{loaderName(inst)} {inst.mcVersion} · {played(inst)}</p></div>
    <PlayButton {...p} inst={inst} />
    <ul>{line(<Package />, mods(inst), fr`Ajouter, désactiver ou mettre à jour`, 'content')}
      {seen && line(<Globe />, seen.worlds > 1 ? fr`${seen.worlds} mondes` : seen.worlds ? fr`1 monde` : fr`Aucun monde`, seen.saved ? fr`Sauvegardé ${ago(seen.saved)}` : fr`Aucune sauvegarde`, 'worlds')}
      {seen && line(<Image />, seen.shots > 1 ? fr`${seen.shots} captures` : seen.shots ? fr`1 capture` : fr`Aucune capture`, seen.last ? fr`La dernière ${ago(seen.last)}` : fr`Touche F2 en jeu`, 'shots')}
      <li><button onClick={() => run(() => api.openFolder(inst.id))}><FolderOpen /><span className="row-text"><strong>{fr`Dossier de l'instance`}</strong><small>{fr`Ouvrir sur ton ordinateur`}</small></span><ChevronRight /></button></li></ul>
    <button onClick={() => go({ page: 'instance', id: inst.id })}>{fr`Gérer l'instance`}</button>
  </aside>
}

const HEX = 232, TALL = 200, GAP = 9
/** Chaque instance est une colonne de basalte vue de dessus. */
export function Orgues(p: HomeProps) {
  const { state, picked: i, pick, go } = p
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 760, notice: 0 })
  useEffect(() => {
    // Taille de la zone elle-même : ni la barre de défilement ni une notification ne doivent déplacer les hexagones.
    const el = box.current!, news = document.querySelector<HTMLElement>('.news')
    const seen = new ResizeObserver(() => setSize({ w: el.offsetWidth - 12, h: el.offsetHeight, notice: news?.offsetHeight ?? 0 }))
    seen.observe(el)
    if (news) seen.observe(news)
    return () => seen.disconnect()
  }, [])
  const { list, sorting } = useArrange(box, arrange(state.instances, state.settings.order), p), dx = HEX * .75 + GAP, dy = TALL + GAP
  const cols = Math.max(2, Math.floor((size.w - HEX) / dx) + 1), rows = Math.ceil((list.length + 1) / cols), tall = rows * dy + dy / 2
  const top = Math.max(48, (size.h - tall) / 2), full = Math.max(size.h, top + tall + (size.notice ? size.notice + 36 : 24))
  const at = (c: number, r: number) => ({ left: c * dx, top: top + r * dy + (c % 2 ? dy / 2 : 0), width: HEX, height: TALL })
  const spot = (n: number) => at(n % cols, Math.floor(n / cols))
  const ghosts = []
  for (let c = 0; c <= cols; c++) for (let r = -Math.ceil(top / dy) - 1; top + r * dy < full; r++) if (c === cols || r < 0 || r * cols + c > list.length) ghosts.push(<i key={`${c} ${r}`} className="hex ghost" style={at(c, r)} />)
  return <div className="orgues">
    <div className="stage">{!i ? <Start {...p} /> : <><div className="intro"><h1>{i.name}</h1><p>{loaderName(i)} {i.mcVersion} · {mods(i)}<br />{i.lastPlayed ? `${playtime(i)}, ${played(i)}` : played(i)}</p></div>
      <div className="actions"><PlayButton {...p} inst={i} /><button className="glass" onClick={() => go({ page: 'instance', id: i.id })}>{fr`Gérer`}</button></div>
      <p className="hint">{fr`Clic droit sur un hexagone pour le personnaliser ou l'envoyer à un ami. Fais-le glisser pour le déplacer.`}</p></>}</div>
    <div className="comb" ref={box} {...sorting}><div className="cells" style={{ height: full }}>{ghosts}
      {list.map((x, n) => <button key={x.id} data-sort={x.id} className="hex" aria-pressed={x === i} style={spot(n)} aria-label={x.art?.nameless ? x.name : undefined} title={x.art?.nameless ? x.name : undefined}
        onClick={() => pick(x.id)} onDoubleClick={() => go({ page: 'instance', id: x.id })} onContextMenu={e => p.menu(e, x)}>
        <HexFace inst={x} live={state.running.includes(x.id)} /></button>)}
      <button className="hex add" style={spot(list.length)} onClick={p.onCreate}><span className="face" /><Plus />{fr`Nouvelle instance`}</button></div></div>
  </div>
}

/** Croquis de chaque interface, pour la choisir dans les réglages. */
const hex = (x: number, y: number) => `M${x + 9} ${y}h18l9 15.5l-9 15.5h-18l-9-15.5z`
const SKETCH: Record<Look, ReactNode> = {
  panorama: <><rect width="160" height="96" fill="#54486c" /><rect y="34" width="160" height="62" fill="#e39a7c" /><circle cx="101" cy="40" r="10" fill="#ffe3b8" /><path d="M0 40h14v8h12v7h14v9h20v8h26v-6h22v-10h20v-9h32v49H0z" fill="#6f5069" /><path d="M0 62h160v34H0z" fill="#1c1826" /><path d="M10 56h62v7H10z" fill="#fff" /><rect x="122" y="52" width="28" height="13" rx="4" fill="var(--accent)" /><path d="M10 74h24v14H10zM39 74h24v14H39zM68 74h24v14H68zM97 74h24v14H97zM126 74h24v14h-24z" fill="#8d6f86" /><path d="M10 7h16v5H10zM34 8h12v3H34zM52 8h12v3H52zM70 8h12v3H70z" fill="#fff" /></>,
  atelier: <><rect width="160" height="96" fill="#fff" /><path d="M0 0h12v96H0z" fill="#1733c9" /><path d="M112 0h48v96h-48z" fill="#edf0fb" /><path d="M20 9h32v6H20z" fill="#10152e" /><path d="M20 24h84v12H20z" fill="#dfe5ff" /><path d="M20 41h84v1H20zM20 54h84v1H20zM20 67h84v1H20zM20 80h84v1H20z" fill="#d7dcef" /><path d="M24 28h26v4H24zM24 46h22v4H24zM24 59h30v4H24zM24 72h18v4H24z" fill="#475071" /><path d="M118 9h36v26h-36z" fill="#e39a7c" /><rect x="118" y="46" width="36" height="11" rx="3" fill="var(--accent)" /><path d="M118 64h28v4h-28zM118 74h22v4h-22z" fill="#475071" /></>,
  orgues: <><rect width="160" height="96" fill="#0c414a" /><path d={[[60, -4], [89, 12], [118, -4], [147, 12], [118, 60], [147, 44], [147, 76]].map(([x, y]) => hex(x, y)).join('')} fill="#175762" /><path d={hex(60, 28)} fill="#7cc3cf" /><path d={hex(89, 44)} fill="#e39a7c" stroke="var(--accent)" strokeWidth="3" /><path d={hex(118, 28)} fill="#2f4a78" /><path d={hex(60, 60)} fill="#d6f2ee" /><path d={hex(89, 76)} fill="#d9512c" /><path d="M8 30h40v7H8zM8 41h22v7H8z" fill="#fff" /><rect x="8" y="55" width="28" height="12" rx="6" fill="var(--accent)" /></>,
  classique: <><rect width="160" height="96" fill="#14171b" /><path d="M36 8h124v88H36z" fill="#1b1f24" /><path d="M36 8h124v36H36z" fill="#46506e" /><path d="M36 30h20l8-9h24l9 8h30l10-10h23v25H36z" fill="#6c7aa6" /><path d="M5 14h26v7H5z" fill="#272c34" /><path d="M8 27h18v3H8zM8 36h20v3H8zM8 45h15v3H8z" fill="#a3acb7" /><path d="M42 54h34v30H42zM81 54h34v30H81zM120 54h34v30h-34z" fill="#2c323a" /><rect x="132" y="34" width="22" height="8" rx="2" fill="var(--accent)" /></>,
}
/** Chaque interface arrive avec le thème et la couleur pour lesquels elle est dessinée. */
const LOOKS: [Look, string, string, Partial<Settings>][] = [
  ['panorama', 'Panorama', fr`Le décor en grand`, { theme: 'dark', accent: 'soufre' }], ['atelier', 'Atelier', fr`Tout en un tableau`, { theme: 'light', accent: 'braise' }],
  ['orgues', 'Orgues', fr`Des colonnes de basalte`, { theme: 'dark', accent: 'braise' }], ['classique', fr`Classique`, fr`Celle d'avant`, { theme: 'dark', accent: 'soufre' }],
]
export const LookPicker = ({ value, save }: { value: Look; save: (p: Partial<Settings>) => void }) => <fieldset><legend>{fr`Interface`}</legend>
  <div className="looks">{LOOKS.map(([k, name, note, extra]) => <label key={k}><input type="radio" name="look" checked={value === k} onChange={() => save({ look: k, ...extra })} />
    <svg viewBox="0 0 160 96" aria-hidden="true" data-accent={extra.accent}>{SKETCH[k]}</svg><strong>{name}</strong><small>{note}</small></label>)}</div>
  <small>{fr`Chacune arrive avec son thème et sa couleur, que tu peux changer ensuite.`}</small></fieldset>
