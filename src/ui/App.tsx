import { Earth, Archive, ChartColumn, Puzzle, House, Image, LayoutGrid, LifeBuoy, Package, Plus, Search, Server, Settings as Gear, Shirt, UserRound, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { AppState, GameVersion, Instance, Loader, LoaderVersion, RustFile, Settings, Task, TransferCard } from '../shared/types'
import { Emblem, Landscape, useClassicArt } from './Columns'
import { arrange, useArrange } from './arrange'
import { Tabs, type SettingsTab, Dialog, loaderName, LOADERS, type Run, type Shared, type View } from './common'
import { Discover } from './Discover'
import { Home, Library } from './Home'
import { HexEditor } from './HexEditor'
import { HostPage } from './Host'
import { ImportDialog, ImportForm } from './Import'
import { InstancePage, Memory } from './Instance'
import { InviteDialog } from './Invite'
import { ago, api, on, translated } from './lib'
import { Logo } from './Logo'
import { Atelier, LookPicker, Orgues, Panorama } from './Looks'
import { InstanceMenu, menuAt, type MenuAt } from './Menu'
import { NewsScreen, unread } from './News'
import { Palette, shortcut } from './Palette'
import { GithubKey, ProjectsPage, showReceived } from './Projects'
import { ModrinthKey } from './Publish'
import { RestoreDialog, TransferPanel } from './Transfer'
import { AddRustDialog, RustDialog } from './Rust'
import { ServersPage } from './Servers'
import { ShotsPage } from './Shots'
import { WorldsPage } from './Worlds'
import { SkinsPage } from './Skins'
import { StatsPage } from './Stats'
import { ReportDialog, StoragePanel } from './Support'
import { Guide } from './Guide'
import { Help } from './Help'
import { More } from './More'

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [view, setView] = useState<View>(firstView)
  const [transfer, setTransfer] = useState<TransferCard | null>(null)
  const [rusting, setRusting] = useState<Instance | null>(null)
  const [hmod, setHmod] = useState<{ path: string; mod: RustFile; into?: string } | null>(null)
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null)
  const [creating, setCreating] = useState(false)
  const [guiding, setGuiding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [demoFor, setDemoFor] = useState<{ inst: Instance; server?: string } | null>(null)
  const [signIn, setSignIn] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [news, setNews] = useState<{ seen?: string } | null>(null)
  /** Instance dont la gestion est affichée sous le décor de Panorama. */
  const [managing, manage] = useState<string>()
  const [leaving, setLeaving] = useState(false)
  const [pickedId, pick] = useState('')
  const [reporting, setReporting] = useState<{ id?: string } | null>(null)
  const [skinsAdded, setSkinsAdded] = useState(0)
  const [dropping, setDropping] = useState(false)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const [styling, setStyling] = useState('')
  const [inviting, setInviting] = useState<{ id: string; server?: string } | null>(null)
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      // Une fenêtre déjà ouverte garde la main.
      if (!document.querySelector('dialog[open]')) setSearching(true)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  useEffect(() => {
    // Basalt n'envoie que ce qui change : on complète ce qu'on a déjà.
    let all: AppState | null = null, early: Partial<AppState> = {}
    const off = on('state', p => { if (all) setState(translated(all = { ...all, ...p })); else early = { ...early, ...p } })
    void api.state().then(s => setState(translated(all = { ...s, ...early })))
    return off
  }, [])
  useEffect(() => { sessionStorage.setItem('view', JSON.stringify(view)) }, [view])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.error ? 9000 : 4000); return () => clearTimeout(t) }, [toast])
  useEffect(() => { if (state) document.documentElement.dataset.accent = state.settings.accent }, [state?.settings.accent])
  // Les boutons de Windows gardent leur taille quand l'interface change d'échelle.
  const zoom = state?.settings.zoom ?? 1
  useEffect(() => { document.documentElement.style.setProperty('--controls', `${Math.ceil(138 / zoom)}px`) }, [zoom])
  const motion = state?.settings.animations
  useEffect(() => { document.documentElement.dataset.motion = motion === false ? 'off' : 'on' }, [motion])
  // Basalt ne se met pas en pause tant qu'un texte écrit est encore à l'écran.
  useEffect(() => {
    const mark = (e: Event) => { const i = e.target; if (i instanceof HTMLTextAreaElement || (i instanceof HTMLInputElement && !/checkbox|radio|range/.test(i.type))) i.dataset.typed = '' }
    addEventListener('input', mark, true)
    return () => removeEventListener('input', mark, true)
  }, [])
  // Rien ne bouge derrière le jeu : les décors se figent quand la fenêtre perd la main.
  useEffect(() => {
    const set = () => { document.documentElement.toggleAttribute('data-asleep', !document.hasFocus()) }
    set(); addEventListener('focus', set); addEventListener('blur', set)
    return () => { removeEventListener('focus', set); removeEventListener('blur', set) }
  }, [])
  const run = useCallback<Run>(async fn => {
    try { await fn(); return true } catch (e) { setToast({ text: (e as Error).message, error: true }); return false }
  }, [])
  const say = useCallback((text: string) => setToast({ text, error: false }), [])

  useEffect(() => on('alert', a => { if (a.show) setView(a.project ? { page: 'projects', open: a.project } : { page: 'servers' }); else say(a.text) }), [say])

  const onProjects = view.page === 'projects', project = onProjects ? view.open : undefined
  const onSkins = view.page === 'skins'
  const instanceId = view.page === 'instance' ? view.id : undefined, dropId = instanceId ?? (view.page === 'host' ? view.id : managing)
  useEffect(() => { if (instanceId) pick(instanceId) }, [instanceId])
  // Reçoit des mods ou des projets partagés, et montre le dernier arrivé.
  const closeMenu = useCallback(() => setMenu(null), [])
  const receive = useCallback((paths: string[], into?: string) => run(async () => {
    const r = await api.addToProject(into, paths)
    if (!r) return
    showReceived(r, { go: setView, say })
  }), [run, say])
  const incoming = state?.incoming
  useEffect(() => { if (incoming) void receive([incoming]) }, [incoming, receive])

  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setDropping(true) } }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDropping(false) }
    const drop = (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault(); setDropping(false)
      const all = [...e.dataTransfer!.files].map(window.basaltPath).filter(Boolean), rusts = all.filter(p => /\.hmod$/i.test(p)), paths = all.filter(p => !rusts.includes(p))
      // Un seul à la fois : chacun demande l'accord du joueur.
      if (rusts.length) void run(async () => { const f = await api.readRustMod(rusts[0]); if (f) { setHmod(f); setRusting(null) } })
      const isShared = (p: string) => /\.basalt$/i.test(p)
      if (paths.some(isShared)) void receive(paths.filter(p => isShared(p) || (onProjects && /\.jar$/i.test(p))))
      else if (paths.length && onSkins) void run(async () => { try { await api.addSkins(paths) } finally { setSkinsAdded(n => n + 1) } })
      else if (paths.length && onProjects) void receive(paths, project)
      else if (paths.length) void run(async () => { const i = await api.importFiles(paths, dropId); if (i && i.id !== managing) setView({ page: 'instance', id: i.id }); else say(paths.length > 1 ? fr`${paths.length} fichiers ajoutés` : fr`Fichier ajouté`) })
    }
    addEventListener('dragover', over); addEventListener('dragleave', leave); addEventListener('drop', drop)
    return () => { removeEventListener('dragover', over); removeEventListener('dragleave', leave); removeEventListener('drop', drop) }
  }, [dropId, managing, onProjects, project, onSkins, run, say, receive])

  const version = state?.version
  useEffect(() => { const seen = state?.settings.seen; if (version && unread(version, seen)) setNews({ seen }) }, [version])

  // Pour un joueur qui n'a encore rien. Noté comme vu à la fermeture : quitter trop vite ne le fait pas perdre.
  const lost = !!state && !state.settings.guided && !state.instances.length && !state.hosts.length && !state.former
  useEffect(() => { if (lost && !news) setGuiding(true) }, [lost, news])

  if (!state) return null
  const start = (i: Instance, demo: boolean, world?: string, server?: string) => {
    if (state.settings.openLogs) setView({ page: 'instance', id: i.id, tab: 'logs' })
    void run(() => api.play(i.id, demo, world, server))
  }
  const play = (i: Instance, world?: string, server?: string) => state.account ? start(i, false, world, server) : setDemoFor({ inst: i, server })
  const shared: Shared = { state, go: setView, run, play, say, report: id => setReporting({ id }), menu: (e, i) => setMenu(menuAt(e, i)), invite: (i, server) => setInviting({ id: i.id, server }), rust: setRusting }
  const official = ({ inst: i, server }: { inst: Instance; server?: string }) => void run(async () => { if (await api.playOfficial(i.id, server)) say(server ? fr`Choisis « ${i.name} (Basalt) », puis Jouer. Le serveur t'attend en haut du menu Multijoueur.` : fr`Dans le launcher officiel, choisis « ${i.name} (Basalt) », puis Jouer`) })
  const current = state.instances.find(i => i.id === instanceId), dropInto = [...state.instances, ...state.hosts].find(i => i.id === dropId), hostId = view.page === 'host' ? view.id : undefined, host = state.hosts.find(h => h.id === hostId)
  const onCreate = () => setCreating(true), onGuide = () => setGuiding(true)
  const styled = state.instances.find(i => i.id === styling), invited = state.instances.find(i => i.id === inviting?.id)
  const { look } = state.settings, classic = look === 'classique', { account } = state
  useClassicArt(classic)
  // Sans choix du joueur, l'instance jouée en dernier.
  const picked = state.instances.find(i => i.id === pickedId) ?? state.instances[0]
  const home = { ...shared, onCreate, onGuide, onImport: () => setImporting(true), picked, pick }
  const onHome = !classic && (view.page === 'home' || (look === 'atelier' && view.page === 'library') || (view.page === 'instance' && !current))
  const nav = (page: 'home' | 'library' | 'discover' | 'projects' | 'shots' | 'skins' | 'servers' | 'stats' | 'settings', label: string, icon: ReactNode) =>
    <button className="nav" aria-current={view.page === page || (page === 'servers' && view.page === 'host') || (page === 'home' && look === 'atelier' && (view.page === 'library' || view.page === 'instance')) ? 'page' : undefined} title={classic ? undefined : label} onClick={() => setView({ page })}>{icon}<span className="clip">{label}</span></button>

  const small = look === 'atelier'
  const brand = <strong className="brand" aria-label="Basalt"><Logo size={small ? 34 : 24} />{!small && 'Basalt'}</strong>
  const search = <button className="nav search-open" title={`${fr`Recherche rapide`} (${shortcut(state.platform)})`} onClick={() => setSearching(true)}><Search /><span className="clip">{fr`Rechercher`}</span><kbd>{shortcut(state.platform)}</kbd></button>
  const pages = <nav>
    {classic && search}
    {nav('home', small ? fr`Mes instances` : fr`Accueil`, small ? <LayoutGrid /> : <House />)}
    {!small && nav('library', fr`Mes instances`, <LayoutGrid />)}
    {nav('discover', fr`Ajouter des mods`, <Puzzle />)}
    {nav('servers', fr`Serveurs`, <Server />)}
    {nav('projects', fr`Mods perso`, <Package />)}
    <More below={look === 'panorama'} current={view.page} open={page => setView({ page })} pages={[{ page: 'worlds', label: fr`Mes mondes`, icon: <Earth /> }, { page: 'shots', label: fr`Captures`, icon: <Image /> }, { page: 'skins', label: fr`Skins`, icon: <Shirt /> }, { page: 'stats', label: fr`Statistiques`, icon: <ChartColumn /> }]} />
    {classic && nav('settings', fr`Réglages`, <Gear />)}
  </nav>
  const bottom = <div className="corner">
    {search}
    <button className="nav" title={account?.name ?? fr`Connecter un compte`} onClick={() => account ? setLeaving(true) : setSignIn(true)}><UserRound /><span className="clip">{account?.name ?? fr`Connecter un compte`}</span></button>
    {nav('settings', fr`Réglages`, <Gear />)}
  </div>
  const cards = <>
    {state.update && !state.tasks.some(t => t.status === 'running' && t.title.startsWith(fr`Mise à jour vers`)) && <div className="update" role="status">
      <strong>Basalt {state.update.version}{' '}{fr`est disponible`}</strong>
      <button className="primary" onClick={() => run(api.updateApp)}>{fr`Mettre à jour`}</button>
      <button className="link" onClick={() => { const { page } = state.update!; void run(() => api.openExternal(page)) }}>{fr`Voir les nouveautés`}</button></div>}
    <Tasks tasks={state.tasks} stopping={state.stopping} /></>

  return (
    <div className="app" data-look={look} data-page={onHome ? 'home' : 'inner'} data-managing={managing ? true : undefined} data-platform={state.platform} data-fullscreen={state.fullscreen}>
      {look === 'panorama' && <div className="scenery" data-dim={!onHome || !!managing || undefined}><Scenery inst={picked} /></div>}
      <header className="titlebar">{classic ? <span className="brand"><Logo size={20} />Basalt</span> : look === 'panorama' && <>{brand}{pages}{bottom}</>}</header>
      {look !== 'panorama' && <aside className="side">
        {classic ? pages : <>{brand}{pages}{bottom}</>}
        {classic && <><SideList {...shared} current={current?.id} />
        <button className="new" onClick={onCreate}><Plus />{fr`Nouvelle instance`}</button>
        {cards}
        {account
          ? <div className="account"><UserRound /><span className="clip">{account.name}</span><button className="link" onClick={() => run(api.logout)}>{fr`Déconnecter`}</button></div>
          : <button className="account" onClick={() => setSignIn(true)}><UserRound />{fr`Connecter un compte`}</button>}</>}
      </aside>}
      <main key={view.page === 'instance' || view.page === 'host' ? view.id : view.page === 'discover' ? `d${view.open ?? ''}${view.kind ?? ''}${view.query ?? ''}${view.lists ?? ''}` : view.page === 'projects' ? `p${view.open ?? ''}` : view.page}>
        {onHome && (look === 'panorama' ? <Panorama {...home} view={view} manage={manage} /> : look === 'atelier' ? <Atelier {...home} /> : <Orgues {...home} />)}
        {classic && view.page === 'home' && <Home {...shared} onGuide={onGuide} onCreate={onCreate} onImport={() => setImporting(true)} />}
        {view.page === 'discover' && <Discover {...shared} target={view.target} kind={view.kind} open={view.open} from={view.from} query={view.query} lists={view.lists} />}
        {view.page === 'projects' && <ProjectsPage {...shared} open={view.open} from={view.from} />}
        {view.page === 'stats' && <StatsPage {...shared} />}
        {(view.page === 'servers' || (view.page === 'host' && !host)) && <ServersPage {...shared} tab={view.page === 'servers' ? view.tab : 'mine'} />}
        {view.page === 'host' && host && <HostPage key={host.id} {...shared} host={host} view={view} />}
        {view.page === 'worlds' && <WorldsPage {...shared} />}
        {view.page === 'shots' && <ShotsPage {...shared} />}
        {view.page === 'skins' && <SkinsPage {...shared} added={skinsAdded} />}
        {view.page === 'settings' && <SettingsPage key={view.tab} {...shared} first={view.tab} showNews={() => setNews({})} onSignIn={() => setSignIn(true)} onLeave={() => setLeaving(true)} />}
        {view.page === 'instance' && current && <InstancePage {...shared} inst={current} view={view} />}
        {!onHome && (view.page === 'library' || (view.page === 'instance' && !current)) && <Library {...shared} onGuide={onGuide} onCreate={onCreate} onImport={() => setImporting(true)} />}
      </main>
      {!classic && <div className="news">{cards}</div>}
      {leaving && account && <Dialog title={account.name} close={() => setLeaving(false)}><p>{fr`Ton compte Minecraft est connecté à Basalt.`}</p><div className="actions end"><button onClick={() => { setLeaving(false); void run(api.logout) }}>{fr`Déconnecter`}</button></div></Dialog>}
      {menu && state.instances.some(i => i.id === menu.inst.id) && <InstanceMenu key={`${menu.x} ${menu.y}`} {...shared} at={{ ...menu, inst: state.instances.find(i => i.id === menu.inst.id)! }} close={closeMenu} customize={look === 'orgues' ? () => setStyling(menu.inst.id) : undefined} />}
      {styled && <HexEditor key={styled.id} inst={styled} state={state} run={run} close={() => setStyling('')} />}
      {invited && <InviteDialog inst={invited} server={inviting!.server} hosts={state.hosts} run={run} say={say} close={() => setInviting(null)} />}
      {searching && <Palette {...shared} target={current?.id ?? picked?.id} onCreate={onCreate} onImport={() => setImporting(true)} close={() => setSearching(false)} />}
      {reporting && <ReportDialog {...shared} id={reporting.id} close={() => setReporting(null)} />}
      {importing && <ImportDialog {...shared} close={() => setImporting(false)} />}
      {rusting && <RustDialog inst={rusting} run={run} state={state} close={() => setRusting(null)} add={f => { setHmod({ ...f, into: rusting.id }); setRusting(null) }} />}
      {hmod && <AddRustDialog key={hmod.path} file={hmod} first={hmod.into ?? current?.id ?? managing} run={run} state={state} close={() => setHmod(null)} done={i => { say(fr`${hmod.mod.name} est dans ${i.name}`); setHmod(null); setRusting(i) }} />}
      {transfer && <RestoreDialog {...{ run, say, card: transfer }} close={() => setTransfer(null)} />}
      {guiding && <Guide {...shared} onTransfer={() => run(async () => { const c = await api.openTransfer(); if (c) { setGuiding(false); if (!state.settings.guided) void api.saveSettings({ guided: true }); setTransfer(c) } })} close={() => { setGuiding(false); if (!state.settings.guided) void api.saveSettings({ guided: true }) }} onImport={() => setImporting(true)} onCreate={onCreate} />}
      {creating && <CreateDialog {...shared} close={() => setCreating(false)} done={i => { setCreating(false); setView({ page: 'instance', id: i.id }) }} />}
      {signIn && <SignIn state={state} close={() => setSignIn(false)} />}
      {demoFor && <Dialog title={fr`Aucun compte connecté`} close={() => setDemoFor(null)}>
        <p>{fr`Joue avec ton compte grâce au launcher officiel de Minecraft : Basalt y ajoute cette instance avec ses mods, et tu cliques sur Jouer là-bas.`}</p>
        <small>{demoFor.server ? fr`Ferme d'abord le launcher officiel s'il est ouvert. Le serveur sera ajouté en haut du menu Multijoueur de cette instance.` : fr`Ferme d'abord le launcher officiel s'il est ouvert. Sans compte, tu peux essayer la démo, limitée dans le temps.`}</small>
        <div className="actions end">
          {!demoFor.server && <button onClick={() => { const i = demoFor.inst; setDemoFor(null); start(i, true) }}>{fr`Lancer la démo`}</button>}
          {state.canLogin && <button onClick={() => { setDemoFor(null); setSignIn(true) }}>{fr`Connecter un compte`}</button>}
          <button className="primary" onClick={() => { const i = demoFor; setDemoFor(null); official(i) }}>{fr`Ouvrir le launcher officiel`}</button>
        </div>
      </Dialog>}
      {state.former > 0 && !fresh && !state.tasks.some(t => t.status === 'running') && <Dialog title={fr`Reprendre tes instances ?`} close={() => setFresh(true)}>
        <p>{fr`L'autre version de Basalt est déjà sur cet ordinateur, avec ${state.former} instances ou serveurs. Basalt peut les copier ici, avec tes mondes, tes mods et tes réglages.`}</p>
        <small>{fr`Ferme d'abord l'autre Basalt et Minecraft. Rien n'y sera effacé : tu pourras la désinstaller ensuite.`}</small>
        <div className="actions end"><button onClick={() => setFresh(true)}>{fr`Plus tard`}</button><button className="primary" onClick={() => { setFresh(true); void run(() => api.takeFormer()).then(ok => { if (ok) say(fr`Tes instances sont là`) }) }}>{fr`Tout reprendre`}</button></div>
      </Dialog>}
      {news && <NewsScreen {...shared} seen={news.seen} close={() => { setNews(null); void run(() => api.saveSettings({ seen: state.version })) }} />}
      {dropping && <div className="dropzone"><p>{dropInto ? <>{fr`Dépose pour ajouter à`}{' '}<strong>{dropInto.name}</strong></> : onProjects ? fr`Dépose les fichiers .jar de tes mods` : onSkins ? fr`Dépose tes skins au format PNG` : fr`Dépose un modpack .mrpack, un .zip de CurseForge ou une invitation .basalt`}</p></div>}
      {toast && <div className="toast" data-error={toast.error || undefined} role={toast.error ? 'alert' : 'status'}><span>{toast.text}</span><button className="icon" aria-label={fr`Fermer`} onClick={() => setToast(null)}><X /></button></div>}
    </div>
  )
}

/** Liste des instances sur le côté de l'interface classique. */
function SideList({ current, ...p }: Shared & { current?: string }) {
  const { state, go } = p, box = useRef<HTMLDivElement>(null)
  const { list, sorting } = useArrange(box, arrange(state.instances, state.settings.order), p, 'y')
  return <div className="side-list" ref={box} {...sorting}>{list.map(i =>
    <button key={i.id} data-sort={i.id} onContextMenu={e => p.menu(e, i)} className="nav" aria-current={current === i.id ? 'page' : undefined} onClick={() => go({ page: 'instance', id: i.id })}>
      <Emblem inst={i} size={24} /><span className="clip">{i.name}</span>{state.running.includes(i.id) && <i className="live" title={fr`En cours`} />}
    </button>)}</div>
}

/** Décor de Panorama : le nouveau apparaît par-dessus l'ancien, sans passer par le noir. */
function Scenery({ inst }: { inst?: Instance }) {
  const key = `${inst?.id} ${inst?.art?.scene} ${inst?.art?.variant} ${inst?.art?.image}`
  const [shown, setShown] = useState([{ key, inst }])
  if (shown.at(-1)!.key !== key) setShown([...shown.slice(-2).filter(s => s.key !== key), { key, inst }])
  return <>{shown.map(s => <span className="drift" key={s.key} onAnimationEnd={e => { if (e.animationName === 'appear') setShown(l => l.slice(l.findIndex(x => x.key === s.key))) }}><Landscape wide seed={s.inst?.id ?? 'basalte'} art={s.inst?.art} /></span>)}
    <span className="motes">{Array.from({ length: 14 }, (_, n) => <i key={n} style={{ left: `${(n * 37 + 5) % 100}%`, animationDelay: `${-n * 1.9}s`, animationDuration: `${17 + n * 5 % 13}s`, scale: String(.6 + n % 4 * .3) }} />)}</span></>
}

function Tasks({ tasks, stopping }: { tasks: Task[]; stopping: string[] }) {
  if (!tasks.length) return null
  return <div className="tasks" aria-live="polite">{tasks.map(t =>
    <div key={t.id} className="task" data-status={t.status}>
      <div className="task-head"><span className="clip">{t.title}</span>
        {t.status === 'error' && <button className="icon" aria-label={fr`Fermer`} onClick={() => api.dismissTask(t.id)}><X /></button>}
        {t.stop && t.status === 'running' && !stopping.includes(t.instanceId!) && <button className="icon" title={fr`Arrêter le lancement`} aria-label={fr`Arrêter le lancement`} onClick={() => api.stop(t.instanceId!)}><X /></button>}</div>
      <small>{t.status === 'error' ? t.error : t.status === 'done' ? fr`Terminé` : t.stop && stopping.includes(t.instanceId!) ? fr`Arrêt en cours…` : `${t.step}${t.total > 1 ? ` ${t.done}/${t.total}` : ''}`}</small>
      {t.status === 'running' && <progress value={t.total ? t.done / t.total : undefined} />}
    </div>)}</div>
}

function CreateDialog({ close, done, ...p }: Shared & { close: () => void; done: (i: Instance) => void }) {
  const { run } = p
  const [from, setFrom] = useState<'new' | 'other'>('new')
  const [versions, setVersions] = useState<GameVersion[]>([])
  const [snapshots, setSnapshots] = useState(false)
  const [name, setName] = useState('')
  const [mc, setMc] = useState('')
  const [loader, setLoader] = useState<Loader>('fabric')
  const [builds, setBuilds] = useState<LoaderVersion[] | null>(null)
  const [build, setBuild] = useState('')
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    setBuilds(null); setBuild(''); setLoadError('')
    if (!mc || loader === 'vanilla') return
    let alive = true
    api.loaderVersions(loader, mc).then(b => { if (alive) setBuilds(b) }, e => { if (alive) setLoadError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [mc, loader])
  const best = builds?.find(b => b.recommended) ?? builds?.[0]
  const missing = loader !== 'vanilla' && builds?.length === 0
  useEffect(() => { void run(async () => { const v = await api.gameVersions(); setVersions(v); setMc(v.find(x => x.type === 'release')!.id) }) }, [run])
  const shown = versions.filter(v => snapshots ? v.type === 'release' || v.type === 'snapshot' : v.type === 'release')
  const submit = (e: FormEvent) => { e.preventDefault(); void run(async () => done(await api.createInstance({ name, mcVersion: mc, loader, loaderVersion: build || best?.version }))) }
  return <Dialog title={fr`Nouvelle instance`} close={close} steady>
    <Tabs items={[['new', fr`Partir de zéro`], ['other', fr`Depuis un autre launcher`]]} value={from} onChange={setFrom} />
    {from === 'other' && <ImportForm {...p} close={close} />}
    <form hidden={from === 'other'} onSubmit={submit}>
    <label>{fr`Nom`}<input autoFocus value={name} maxLength={60} placeholder={mc && fr`Minecraft ${mc}`} onChange={e => setName(e.target.value)} /></label>
    <label>{fr`Version de Minecraft`}<select value={mc} onChange={e => setMc(e.target.value)}>{shown.map(v => <option key={v.id}>{v.id}</option>)}</select></label>
    <label className="check"><input type="checkbox" checked={snapshots} onChange={e => setSnapshots(e.target.checked)} /><span className="helped">{fr`Afficher les snapshots`}<Help word="snapshot" /></span></label>
    <fieldset><legend><span className="helped">{fr`Mods`}<Help word="loader" /></span></legend><div className="segments">
      {LOADERS.map(([l, label]) => <label key={l}><input type="radio" name="loader" checked={loader === l} onChange={() => setLoader(l)} />{label}</label>)}</div></fieldset>
    {loadError ? <p className="error" role="alert">{loadError}</p> : missing ? <p className="error" role="alert">{loaderName({ loader })}{' '}{fr`n'est pas disponible pour Minecraft`}{' '}{mc}.</p>
      : loader !== 'vanilla' && <label>{fr`Version de`}{' '}{loaderName({ loader })}<select disabled={!builds} value={build} onChange={e => setBuild(e.target.value)}><option value="">{best ? `${best.version} (${best.recommended ? fr`recommandée` : fr`la plus récente`})` : fr`Chargement…`}</option>{builds?.filter(b => b !== best).slice(0, 80).map(b => <option key={b.version}>{b.version}</option>)}</select></label>}
    {loader === 'forge' && !missing && <small>{fr`Forge vit des publicités de son site, que Basalt ne montre pas.`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal('https://www.patreon.com/LexManos'))}>{fr`Soutenir Forge`}</button></small>}
    <div className="actions end"><button className="primary" disabled={!mc || missing || (loader !== 'vanilla' && !builds)}>{fr`Créer l'instance`}</button></div>
  </form></Dialog>
}

const ACCENTS: [Settings['accent'], string][] = [['soufre', fr`Soufre`], ['lichen', fr`Lichen`], ['lagon', fr`Lagon`], ['braise', fr`Braise`], ['lilas', fr`Lilas`]]
const THEMES: [Settings['theme'], string][] = [['system', fr`Comme le système`], ['dark', fr`Sombre`], ['light', fr`Clair`]]

const LANGUAGES: [Settings['language'], string][] = [['system', fr`Comme le système`], ['fr', 'Français'], ['en', 'English']]

const BACKUPS: [Settings['backups'], string][] = [['off', fr`Jamais`], ['day', fr`Chaque jour`], ['week', fr`Chaque semaine`]]

/** Après une pause, Basalt rouvre la page où il était. */
function firstView(): View {
  const q = new URLSearchParams(location.search)
  if (q.get('page') === 'servers') return { page: 'servers' }
  if (q.get('page')?.startsWith('own:')) return { page: 'projects', open: q.get('page')! }
  try { if (q.get('woken')) return JSON.parse(sessionStorage.getItem('view')!) ?? { page: 'home' } } catch { /* page oubliée */ }
  return { page: 'home' }
}

const OPTIONS: [Settings['copyOptions'], string][] = [['off', fr`Jamais`], ['new', fr`Les nouvelles`], ['all', fr`Toutes`]]

const PANES: [SettingsTab, string][] = [['look', fr`Apparence`], ['game', fr`Jeu`], ['backups', fr`Sauvegardes`], ['account', fr`Compte`], ['advanced', fr`Avancé`]]

function SettingsPage({ showNews, first, onSignIn, onLeave, ...p }: Shared & { first?: SettingsTab; showNews: () => void; onSignIn: () => void; onLeave: () => void }) {
  const { state, run, say, report } = p
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const check = async () => { setChecking(true); await run(async () => { if (!await api.checkApp()) say(fr`Basalt est à jour`) }); setChecking(false) }
  const s = state.settings
  const [tab, setTab] = useState(first ?? 'look')
  const [memory, setMemory] = useState(s.defaultMemoryMb)
  const save = (p: Partial<Settings>) => run(() => api.saveSettings(p))
  useEffect(() => { if (memory === s.defaultMemoryMb) return; const t = setTimeout(() => save({ defaultMemoryMb: memory }), 400); return () => clearTimeout(t) }, [memory])
  return <><div className="head"><h1>{fr`Réglages`}</h1></div>
    <Tabs items={PANES} value={tab} onChange={setTab} />
    <div className="settings" key={tab}>
      {tab === 'look' && <>
        <LookPicker value={s.look} save={save} />
        <fieldset><legend>{fr`Thème`}</legend><div className="segments three">{THEMES.map(([k, l]) => <label key={k}><input type="radio" name="theme" checked={s.theme === k} onChange={() => save({ theme: k })} />{l}</label>)}</div></fieldset>
        <fieldset><legend>{fr`Couleur`}</legend><div className="swatches">{ACCENTS.map(([k, l]) => <label key={k} data-accent={k}><input type="radio" name="accent" checked={s.accent === k} onChange={() => save({ accent: k })} /><span />{l}</label>)}</div></fieldset>
        <fieldset><legend>{fr`Taille de l'interface`}</legend><div className="segments four">{[0.9, 1, 1.1, 1.25].map(z => <label key={z}><input type="radio" name="zoom" checked={s.zoom === z} onChange={() => save({ zoom: z })} />{Math.round(z * 100)} %</label>)}</div></fieldset>
        <fieldset><legend>{fr`Langue`}</legend><div className="segments three">{LANGUAGES.map(([k, l]) => <label key={k}><input type="radio" name="language" checked={s.language === k} onChange={() => save({ language: k })} />{l}</label>)}</div></fieldset>
        <label className="line"><span>{fr`Animations`}<small>{fr`Décors qui bougent, pages et boutons animés.`}</small></span><input type="checkbox" className="switch" checked={s.animations} onChange={e => save({ animations: e.target.checked })} /></label>
        {s.order && <div className="line"><span>{fr`Instances rangées à la main`}<small>{fr`L'ordre automatique met les favorites d'abord, puis la dernière partie.`}</small></span><button onClick={() => save({ order: undefined })}>{fr`Ordre automatique`}</button></div>}</>}
      {tab === 'game' && <>
        <Memory value={memory} max={state.totalMemoryMb} onChange={setMemory} />
        <small>{fr`Cette mémoire s'applique aux nouvelles instances.`}</small>
        <fieldset><legend>{fr`Reprendre mes réglages Minecraft`}</legend><div className="segments three">{OPTIONS.map(([k, l]) => <label key={k}><input type="radio" name="options" checked={s.copyOptions === k} onChange={() => save({ copyOptions: k })} />{l}</label>)}</div>
          <small className="under">{s.copyOptions === 'all' ? fr`Change une touche ou le volume dans une instance : les autres suivent à leur prochain lancement. Tu peux en laisser une à part dans ses réglages avancés.` : s.copyOptions === 'new' ? fr`Une nouvelle instance commence avec tes touches, ton volume, ta sensibilité et ta langue.` : fr`Chaque nouvelle instance commence avec les réglages d'origine de Minecraft.`}</small></fieldset>
        {state.canDiscord && <label className="line"><span>{fr`Montrer à quoi je joue dans Discord`}<small>{fr`Tes amis voient le nom de l'instance et sa version, jamais l'adresse d'un serveur.`}</small></span><input type="checkbox" className="switch" checked={s.discord} onChange={e => save({ discord: e.target.checked })} /></label>}
        <label className="line"><span>{fr`Masquer Basalt pendant le jeu`}<small>{fr`La fenêtre revient quand tu fermes Minecraft.`}</small></span><input type="checkbox" className="switch" checked={s.hideOnLaunch} onChange={e => save({ hideOnLaunch: e.target.checked })} /></label>
        <label className="line"><span>{fr`Laisser la mémoire à Minecraft`}<small>{fr`Si tu ne regardes pas Basalt pendant une minute de jeu, il se met en pause. Un clic le rouvre.`}</small></span><input type="checkbox" className="switch" checked={s.rest} onChange={e => save({ rest: e.target.checked })} /></label></>}
      {tab === 'backups' && <>
      <fieldset><legend>{fr`Sauvegarde régulière des mondes`}</legend><div className="segments three">{BACKUPS.map(([k, l]) => <label key={k}><input type="radio" name="backups" checked={s.backups === k} onChange={() => save({ backups: k })} />{l}</label>)}</div>
        <small className="under">{fr`Basalt sauvegarde les mondes où tu as joué, quand il est ouvert. Les 5 dernières sauvegardes de chaque monde sont gardées.`}{s.lastBackup && <><br />{fr`Dernière vérification ${ago(s.lastBackup)}.`}</>}</small></fieldset>
      <div className="line"><span>{fr`Copie dans un autre dossier`}<small className="path">{s.backupDir ?? fr`Choisis par exemple ton dossier iCloud ou Google Drive.`}</small></span><div className="actions">{s.backupDir && <button onClick={() => save({ backupDir: undefined })}>{fr`Retirer`}</button>}<button onClick={() => run(() => api.chooseBackupDir())}>{s.backupDir ? fr`Changer` : fr`Choisir`}</button></div></div>
      <div className="actions"><button disabled={saving} onClick={async () => { setSaving(true); await run(async () => { const n = await api.backupAll(); say(n > 1 ? fr`${n} mondes sauvegardés` : n ? fr`1 monde sauvegardé` : fr`Tous tes mondes étaient déjà sauvegardés`) }); setSaving(false) }}><Archive />{saving ? fr`Sauvegarde…` : fr`Sauvegarder maintenant`}</button></div>
        <label className="line"><span>{fr`Sauvegarder les mondes avant de mettre des mods à jour`}<small>{fr`Si une mise à jour abîme un monde, tu le restaures depuis l'onglet Mondes.`}</small></span><input type="checkbox" className="switch" checked={s.backupOnUpdate} onChange={e => save({ backupOnUpdate: e.target.checked })} /></label></>}
      {tab === 'account' && <>
        <div className="line"><span>{state.account?.name ?? fr`Compte Minecraft`}<small>{state.account ? fr`Ton compte Minecraft est connecté à Basalt.` : fr`Aucun compte connecté. Tu peux jouer avec ton compte grâce au launcher officiel.`}</small></span>{state.account ? <button onClick={onLeave}>{fr`Déconnecter`}</button> : <button onClick={onSignIn}>{fr`Connecter un compte`}</button>}</div>
        <CurseKey state={state} run={run} say={say} />
        <GithubKey state={state} run={run} say={say} />
        <ModrinthKey state={state} run={run} say={say} /></>}
      {tab === 'advanced' && <>
        <label className="line"><span>{fr`Ouvrir le journal au lancement`}<small>{fr`Pour suivre ce que Minecraft écrit pendant qu'il démarre.`}</small></span><input type="checkbox" className="switch" checked={s.openLogs} onChange={e => save({ openLogs: e.target.checked })} /></label>
        <label className="line"><span>{fr`Jouer en Rust (expérimental)`}<small>{fr`Ajoute un bouton en forme de fiole dans tes instances, et une ligne dans leur clic droit.`}</small></span><input type="checkbox" className="switch" checked={s.rust} onChange={e => save({ rust: e.target.checked })} /></label>
        <div className="line"><span>{fr`Dossier de Basalt`}<small className="path">{state.dataDir}</small></span><button onClick={() => run(() => api.openDataFolder())}>{fr`Ouvrir le dossier`}</button></div>
        <TransferPanel {...{ run, say }} />
        <StoragePanel {...p} /></>}
    </div>
    <p className="note">Basalt {state.version}. {!state.store && <button className="link" disabled={checking} onClick={check}>{checking ? fr`Vérification…` : fr`Chercher une mise à jour`}</button>}{' '}<button className="link" onClick={showNews}>{fr`Revoir les nouveautés`}</button>{' '}<button className="link" onClick={() => report()}>{fr`Signaler un problème`}</button><br />{fr`Projet indépendant, non affilié à Mojang, Microsoft ou Modrinth.`}</p></>
}

function CurseKey({ state, run, say }: Pick<Shared, 'state' | 'run' | 'say'>) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (k: string) => { setBusy(true); if (await run(() => api.setCurseforgeKey(k))) { setKey(''); say(k ? fr`CurseForge est activé` : fr`Clé oubliée`) } setBusy(false) }
  if (state.curseforge === 'basalt') return null
  if (state.curseforge) return <div className="line"><span>{fr`CurseForge est activé`}<small>{fr`Ta clé reste chiffrée sur cet ordinateur.`}</small></span><button disabled={busy} onClick={() => save('')}>{fr`Retirer la clé`}</button></div>
  return <form onSubmit={e => { e.preventDefault(); void save(key) }}><label>{fr`Clé CurseForge`}<div className="pair"><input type="password" value={key} autoComplete="off" spellCheck={false} onChange={e => setKey(e.target.value)} /><button disabled={busy || !key.trim()}>{busy ? fr`Vérification…` : fr`Activer`}</button></div>
    <small>{fr`Elle donne accès aux mods et modpacks de CurseForge. Elle est gratuite :`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal('https://console.curseforge.com/'))}>{fr`créer ma clé`}</button></small></label></form>
}

function SignIn({ state, close }: { state: AppState; close: () => void }) {
  const [step, setStep] = useState<'start' | 'waiting'>('start')
  const [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; void api.cancelLogin() } }, [])
  const start = () => {
    setError(''); setStep('waiting')
    api.login().then(() => alive.current && close(), e => { if (alive.current) { setError(e.message); setStep('start') } })
  }
  return <Dialog title={fr`Connexion Microsoft`} close={close}>
    {!state.canLogin ? <p>{fr`La connexion n'est pas encore activée dans cette version de Basalt. En attendant, clique sur`}{' '}<strong>{fr`Jouer`}</strong>{' '}{fr`dans une instance : le launcher officiel de Minecraft la lancera avec ton compte.`}</p>
      : step === 'waiting' ? <><p>{fr`Choisis ton compte dans le navigateur. Basalt se connectera tout seul.`}</p>
        <div className="actions end"><button onClick={() => api.reopenLogin()}>{fr`Rouvrir la page`}</button></div></>
      : <><p>{fr`Connecte le compte Microsoft avec lequel tu as acheté Minecraft. Ton mot de passe reste chez Microsoft.`}</p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions end"><button className="primary" onClick={start}>{error ? fr`Réessayer` : fr`Se connecter avec Microsoft`}</button></div></>}
  </Dialog>
}
