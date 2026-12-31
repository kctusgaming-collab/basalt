import DOMPurify from 'dompurify'
import { ArrowLeft, ChevronDown, Download, ExternalLink, ListPlus, Package, Search } from 'lucide-react'
import { marked } from 'marked'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, Project, ProjectKind, ListItem, ProjectVersion, SearchHit, SearchQuery, Source } from '../shared/types'
import { contentOf, Empty, loaderName, Tabs, type Shared } from './common'
import { ago, api, compact } from './lib'
import { VersionDialog } from './Versions'
import { Help } from './Help'
import { ListsTab, SaveToList } from './Lists'
import { Target } from './Target'

const KINDS: [ProjectKind, string][] = [['mod', fr`Mods`], ['modpack', fr`Modpacks`], ['resourcepack', fr`Packs de textures`], ['shader', fr`Shaders`]]
const CATEGORIES: Record<ProjectKind, [string, string][]> = {
  mod: [['optimization', fr`Optimisation`], ['adventure', fr`Aventure`], ['decoration', fr`Décoration`], ['equipment', fr`Équipement`], ['food', fr`Nourriture`], ['game-mechanics', fr`Mécaniques de jeu`], ['library', fr`Bibliothèque`], ['magic', fr`Magie`], ['mobs', fr`Créatures`], ['storage', fr`Stockage`], ['technology', fr`Technologie`], ['transportation', fr`Transport`], ['utility', fr`Utilitaire`], ['worldgen', fr`Génération du monde`]],
  modpack: [['adventure', fr`Aventure`], ['challenging', fr`Difficile`], ['combat', fr`Combat`], ['kitchen-sink', fr`Un peu de tout`], ['lightweight', fr`Léger`], ['magic', fr`Magie`], ['multiplayer', fr`Multijoueur`], ['optimization', fr`Optimisation`], ['quests', fr`Quêtes`], ['technology', fr`Technologie`]],
  resourcepack: [['16x', '16x'], ['32x', '32x'], ['64x', '64x'], ['128x', '128x'], ['realistic', fr`Réaliste`], ['simplistic', fr`Épuré`], ['themed', fr`À thème`], ['vanilla-like', fr`Proche du jeu`], ['gui', fr`Interface`], ['audio', fr`Sons`]],
  shader: [['fantasy', fr`Fantastique`], ['realistic', fr`Réaliste`], ['semi-realistic', fr`Semi-réaliste`], ['vanilla-like', fr`Proche du jeu`], ['cartoon', fr`Dessin animé`], ['potato', fr`Très léger`], ['low', fr`Léger`], ['high', fr`Exigeant`]],
}
const labels = Object.fromEntries(Object.values(CATEGORIES).flat())

/** Dernière instance choisie ici : on la retrouve en revenant sur la page. */
let lastInto = ''

type Install = (projectId: string, versionId?: string) => Promise<void>

export function Discover({ target, kind: firstKind, open: firstOpen, from, query: firstQuery = '', lists: firstLists = false, ...p }: Shared & { target?: string; kind?: ProjectKind; open?: string; from?: string; query?: string; lists?: boolean }) {
  const { state, run, go, say } = p
  const [kind, setKind] = useState<ProjectKind>(firstKind ?? 'mod')
  const [wanted, setSource] = useState<Source>(firstOpen?.startsWith('cf:') ? 'curseforge' : 'modrinth')
  const [into, choose] = useState(() => target ?? ([...state.instances, ...state.hosts].some(i => i.id === lastInto) ? lastInto : state.instances[0]?.id ?? ''))
  const setInto = (id: string) => { lastInto = id; choose(id) }
  // Les plugins se prennent sur Modrinth.
  const plugins = kind === 'mod' && state.hosts.some(h => h.id === into && h.loader === 'paper'), source: Source = plugins ? 'modrinth' : wanted
  const site = source === 'curseforge' ? 'CurseForge' : 'Modrinth', locked = source === 'curseforge' && !state.curseforge
  const [open, setOpen] = useState(firstOpen)
  const [onLists, setOnLists] = useState(firstLists)
  const [listing, setListing] = useState<ListItem | null>(null)
  const [text, setText] = useState(firstQuery)
  const [query, setQuery] = useState(firstQuery)
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<SearchQuery['sort']>('relevance')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [total, setTotal] = useState(0)
  const [status, setStatus] = useState<'loading' | 'ready' | string>('loading')
  const [busy, setBusy] = useState<string[]>([])
  const all = [...state.instances, ...state.hosts], chosen = all.find(i => i.id === into)
  // Un serveur ne reçoit que des mods.
  const inst = chosen?.host && kind !== 'mod' ? state.instances[0] : chosen, hosted = !!inst?.host
  const mcVersion = kind === 'modpack' ? undefined : inst?.mcVersion
  const loader = kind === 'mod' && inst?.loader !== 'vanilla' ? inst?.loader : undefined
  const seq = useRef(0), root = useRef<HTMLDivElement>(null), scroll = useRef(0)

  useEffect(() => { const t = setTimeout(() => setQuery(text), 300); return () => clearTimeout(t) }, [text])
  const load = useCallback(async (offset: number) => {
    const mine = ++seq.current
    if (locked) { setHits([]); setStatus('ready'); return }
    setStatus('loading')
    if (!offset) setHits([])
    try {
      const r = await api.search({ source, kind, query, sort, mcVersion, loader, server: hosted || undefined, category: source === 'modrinth' && category ? category : undefined, offset })
      if (mine !== seq.current) return
      setHits(h => offset ? [...h, ...r.hits] : r.hits); setTotal(r.total); setStatus('ready')
    } catch (e) { if (mine === seq.current) setStatus((e as Error).message) }
  }, [source, locked, kind, query, sort, mcVersion, loader, hosted, category])
  useEffect(() => { void load(0) }, [load])

  const main = () => root.current?.closest('main')
  const show = (id: string) => { scroll.current = main()?.scrollTop ?? 0; setOpen(id); requestAnimationFrame(() => main()?.scrollTo(0, 0)) }
  // Ouvert depuis une instance, le projet ramène à son contenu, à la même ligne.
  const origin = open === firstOpen ? all.find(i => i.id === from) : undefined
  const back = () => { if (origin) return go(contentOf(origin, open)); setOpen(undefined); requestAnimationFrame(() => main()?.scrollTo(0, scroll.current)) }

  const install: Install = async (projectId, versionId) => {
    setBusy(b => [...b, projectId])
    await run(async () => {
      if (kind === 'modpack') { const i = await api.installModpack(projectId, versionId); go({ page: 'instance', id: i.id }) }
      else { const added = await api.installProject(inst!.id, projectId, kind, versionId); say(added.length ? fr`Ajouté à ${inst!.name} : ${added.join(', ')}` : fr`À télécharger sur CurseForge : ouvre ${inst!.name} pour voir le lien`) }
    })
    setBusy(b => b.filter(x => x !== projectId))
  }
  const [choosing, setChoosing] = useState<{ id: string; title: string } | null>(null)
  const action = (id: string, title: string, main = false) => {
    const choose = () => setChoosing({ id, title })
    if (busy.includes(id)) return <button disabled>{fr`Installation…`}</button>
    if (kind !== 'modpack' && inst?.content.some(c => c.projectId === id || `cf:${c.curse}` === id)) return <button title={fr`Installé`} onClick={choose}>{fr`Changer de version`}</button>
    return <div className="split"><button className={main ? 'primary' : undefined} disabled={kind !== 'modpack' && !inst} title={kind === 'modpack' || inst ? undefined : fr`Crée d'abord une instance`} onClick={() => install(id)}><Download />{kind === 'modpack' ? fr`Installer` : fr`Ajouter`}</button><button className={main ? 'primary' : undefined} disabled={kind !== 'modpack' && !inst} title={fr`Choisir la version`} aria-label={fr`Choisir la version de ${title}`} onClick={choose}><ChevronDown /></button></div>
  }
  const keep = (id: string, title: string, icon?: string) => kind !== 'modpack' && !plugins && <button className="icon" aria-label={fr`Mettre ${title} dans une liste`} title={fr`Mettre dans une liste`} onClick={() => setListing({ projectId: id, kind, title, icon })}><ListPlus /></button>
  const picker = <Target kind={onLists && !open ? 'mod' : kind} inst={inst} instances={state.instances} hosts={kind === 'mod' || onLists ? state.hosts.filter(h => h.loader !== 'vanilla') : []} choose={setInto} />

  return <div ref={root} className="stack">
    {open && <ProjectPage key={open} id={open} kind={kind} inst={inst} back={back} run={run} busy={busy.includes(open)} install={install} origin={origin} fromList={onLists} action={(title, icon) => <>{keep(open, title, icon)}{action(open, title, true)}</>} picker={picker} />}
    {listing && <SaveToList lists={state.lists} items={[listing]} say={say} close={() => setListing(null)} />}
    {choosing && <VersionDialog {...choosing} kind={kind} inst={inst} close={() => setChoosing(null)} install={v => install(choosing.id, v)} />}
    <div className="stack" hidden={!!open}>
      <div className="head"><h1 className="helped">{fr`Ajouter des mods`}<Help word={plugins && kind === 'mod' ? 'plugin' : kind} /></h1>{!plugins && !onLists && <div className="segments two" role="radiogroup" aria-label={fr`Site`}>{(['modrinth', 'curseforge'] as const).map(s => <label key={s}><input type="radio" name="source" checked={source === s} onChange={() => setSource(s)} />{s === 'modrinth' ? 'Modrinth' : 'CurseForge'}</label>)}</div>}</div>
      {picker}
      <Tabs<ProjectKind | 'lists'> items={plugins ? KINDS.map(([k, l]) => [k, k === 'mod' ? fr`Plugins` : l]) : [...KINDS, ['lists', state.lists.length ? fr`Mes listes (${state.lists.length})` : fr`Mes listes`]]} value={onLists && !plugins ? 'lists' : kind} onChange={k => { setOnLists(k === 'lists'); if (k !== 'lists') { setKind(k); setCategory('') } }} />
      {onLists && !plugins ? <ListsTab {...p} inst={chosen} show={i => { setKind(i.kind); show(i.projectId) }} /> : <>
      <div className="toolbar">
        <div className="search"><Search /><input type="search" aria-label={fr`Rechercher`} placeholder={fr`Rechercher sur ${site}`} value={text} onChange={e => setText(e.target.value)} /></div>
        {source === 'modrinth' && <select aria-label={fr`Catégorie`} value={category} onChange={e => setCategory(e.target.value)}><option value="">{fr`Toutes catégories`}</option>{CATEGORIES[kind].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        <select aria-label={fr`Trier`} value={sort} onChange={e => setSort(e.target.value as SearchQuery['sort'])}><option value="relevance">{fr`Pertinence`}</option><option value="downloads">{fr`Téléchargements`}</option><option value="updated">{fr`Mis à jour`}</option><option value="newest">{fr`Nouveautés`}</option></select>
      </div>
      <ul className="rows">{hits.map(h => <li key={h.project_id}>
        <button className="row-main" onClick={() => show(h.project_id)}>
          {h.icon_url ? <img src={h.icon_url} alt="" width={64} height={64} loading="lazy" /> : <span className="noicon big"><Package /></span>}
          <span className="row-text"><strong className="clip">{h.title} <em>{fr`par`}{' '}{h.author}</em></strong><span className="desc">{h.description}</span>
            <small className="clip">{[fr`${compact(h.downloads)} téléchargements`, ...h.categories.map(c => labels[c]).filter(Boolean).slice(0, 3)].join(' · ')}</small></span></button>
        {keep(h.project_id, h.title, h.icon_url)}{action(h.project_id, h.title)}</li>)}</ul>
      {locked ? <Empty title={fr`CurseForge demande une clé`}><p>{fr`Elle est gratuite. Crée-la sur le site de CurseForge, puis colle-la dans les réglages de Basalt.`}</p><button className="primary" onClick={() => go({ page: 'settings', tab: 'account' })}>{fr`Ouvrir les réglages`}</button></Empty>
        : status === 'loading' ? <p className="note">{fr`Recherche…`}</p>
        : status !== 'ready' ? <Empty title={fr`${site} ne répond pas`}><p>{status}</p><button onClick={() => load(hits.length)}>{fr`Réessayer`}</button></Empty>
        : !hits.length ? <Empty title={fr`Aucun résultat`}><p>{mcVersion ? fr`Rien ne correspond pour Minecraft ${mcVersion}${loader ? fr` avec ${loaderName({ loader })}` : ''}. Essaie un autre mot, une autre catégorie ou une autre instance.` : fr`Essaie un autre mot ou une autre catégorie.`}</p></Empty>
        : hits.length < total && <button className="more" onClick={() => load(hits.length)}>{fr`Afficher plus`}</button>}</>}
    </div>
  </div>
}

function ProjectPage({ id, kind, inst, back, run, busy, install, action, origin, picker, fromList }: { fromList: boolean; id: string; kind: ProjectKind; inst?: Instance; back: () => void; run: Shared['run']; busy: boolean; install: Install; action: (title: string, icon?: string) => ReactNode; origin?: Instance; picker: ReactNode }) {
  const [project, setProject] = useState<Project | null>(null)
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'about' | 'gallery' | 'versions'>('about')
  const mc = kind === 'modpack' ? undefined : inst?.mcVersion, loader = inst?.loader
  useEffect(() => { api.project(id).then(setProject, e => setError(e.message)) }, [id])
  useEffect(() => { setVersions(null); api.projectVersions(id, kind, mc, loader).then(setVersions, () => setVersions([])) }, [id, kind, mc, loader])
  // Le texte vient du site : il est nettoyé, et seules les images hébergées par Modrinth ou CurseForge sont gardées.
  const body = useMemo(() => {
    if (!project) return ''
    const dom = DOMPurify.sanitize(marked.parse(project.body, { async: false }), { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'video', 'audio'], FORBID_ATTR: ['style', 'class', 'id'] })!
    for (const img of dom.querySelectorAll('img')) if (!/^https:\/\/(cdn\.modrinth\.com|media\.forgecdn\.net)\//.test(img.src)) img.remove()
    for (const a of dom.querySelectorAll('a')) if (!a.textContent?.trim() && !a.querySelector('img')) a.remove()
    const box = document.createElement('div')
    box.append(dom)
    return box.innerHTML
  }, [project])
  const follow = (e: MouseEvent) => {
    const a = (e.target as Element).closest('a')
    if (!a) return
    e.preventDefault()
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('https://')) void run(() => api.openExternal(href))
  }
  const top = <button className="link back" onClick={back}><ArrowLeft />{origin ? fr`Retour à ${origin.name}` : fromList ? fr`Retour à mes listes` : fr`Retour aux résultats`}</button>
  if (error) return <>{top}<Empty title={fr`Ce projet n'a pas pu s'ouvrir`}><p>{error}</p></Empty></>
  if (!project) return <>{top}<p className="note">{fr`Chargement…`}</p></>
  const links = [id.startsWith('cf:') ? [fr`Voir sur CurseForge`, project.page] : [fr`Voir sur Modrinth`, `https://modrinth.com/${inst?.loader === 'paper' ? 'plugin' : kind}/${project.slug}`], [fr`Code source`, project.source_url], [fr`Signaler un bug`, project.issues_url], ['Wiki', project.wiki_url], ['Discord', project.discord_url]].filter((l): l is [string, string] => !!l[1]?.startsWith('https://'))
  return <>{top}
    <div className="project-head">{project.icon_url ? <img src={project.icon_url} alt="" width={96} height={96} /> : <span className="noicon"><Package /></span>}
      <div className="row-text"><h1>{project.title}</h1><p>{project.description}</p><small>{compact(project.downloads)}{' '}{fr`téléchargements ·`}{' '}{compact(project.followers)}{' '}{fr`abonnés · mis à jour`}{' '}{ago(project.updated)}</small></div>
      <div className="project-get">{action(project.title, project.icon_url)}</div></div>
    {picker}
    <Tabs value={tab} onChange={setTab} items={[['about', fr`Présentation`], ...(project.gallery.length ? [['gallery', fr`Galerie (${project.gallery.length})`] as ['gallery', string]] : []), ['versions', fr`Versions`]]} />
    {tab === 'about' && <div className="about"><article className="prose" onClick={follow} dangerouslySetInnerHTML={{ __html: body }} />
      <aside className="facts">{project.license && <p><small>{fr`Licence`}</small>{project.license.name || project.license.id}</p>}
        {project.categories.some(c => labels[c]) && <p><small>{fr`Catégories`}</small>{project.categories.map(c => labels[c]).filter(Boolean).join(', ')}</p>}
        {links.map(([l, u]) => <button key={l} className="link" onClick={() => run(() => api.openExternal(u))}><ExternalLink />{l}</button>)}</aside></div>}
    {tab === 'gallery' && <ul className="gallery">{project.gallery.map(g => <li key={g.url}><img src={g.url} alt={g.title ?? ''} loading="lazy" />{g.title && <small>{g.title}</small>}</li>)}</ul>}
    {tab === 'versions' && (!versions ? <p className="note">{fr`Chargement…`}</p> : !versions.length ? <Empty title={fr`Aucune version compatible`}><p>{mc ? fr`Rien pour Minecraft ${mc}${kind === 'mod' && inst ? fr` avec ${loaderName(inst)}` : ''}.` : fr`Ce modpack n'a aucune version que Basalt peut lancer.`}</p></Empty>
      : <ul className="rows compact">{versions.map(v => <li key={v.id}><div className="row-main"><span className="row-text"><strong className="clip">{v.number}{v.type !== 'release' && <em> {v.type === 'beta' ? fr`bêta` : fr`alpha`}</em>}</strong><small className="clip">{ago(v.date)}{' '}{fr`· Minecraft`}{' '}{v.gameVersions.slice(-3).join(', ')}{kind === 'modpack' && ` · ${v.loaders.map(l => loaderName({ loader: l })).join(', ')}`}</small></span></div>
        {inst?.content.some(c => c.versionId === v.id) && kind !== 'modpack' ? <button disabled>{fr`Installée`}</button> : <button disabled={busy || (kind !== 'modpack' && !inst)} onClick={() => install(id, v.id)}><Download />{fr`Installer`}</button>}</li>)}</ul>)}
  </>
}
