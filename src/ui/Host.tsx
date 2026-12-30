import { Archive, ArrowLeft, Ban, Check, ChevronDown, CloudRain, Copy, Crown, FolderOpen, Globe, House, LoaderCircle, LogOut, Megaphone, Moon, Play, Plus, RotateCw, Send, Server as Rack, Square, Sun, Trash2, TriangleAlert, Undo2, UserPlus, UserRound, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { fr, lang } from '../shared/i18n'
import type { Backup, GameVersion, Host, HostPlayers, Instance, Loader, LoaderVersion, PlayerAction, World } from '../shared/types'
import { Emblem } from './Columns'
import { FindCulprit, SearchCard } from './Culprit'
import { Dialog, loaderName, LOADERS, PAPER, Empty, Tabs, type HostTab, type Shared } from './common'
import { Content, Logs, Memory } from './Instance'
import { ago, api, fileSize, gigas } from './lib'
import { duration } from './Stats'
import { MoveDialog } from './Versions'
import { Help } from './Help'

const STATUS: Record<Host['live']['status'], string> = { stopped: fr`Arrêté`, preparing: fr`Préparation…`, starting: fr`Ouverture…`, running: fr`Ouvert`, stopping: fr`Arrêt en cours…` }
export const HostStatus = ({ host }: { host: Host }) => <span className="status" data-status={host.live.status}><i />{STATUS[host.live.status]}</span>

/** Instance qui peut rejoindre ce serveur : celle choisie, sinon une avec la même version et le même loader. */
export function partner(h: Host, instances: Instance[]): Instance | undefined {
  const same = instances.filter(i => i.mcVersion === h.mcVersion)
  return same.find(i => i.id === h.host.instanceId) ?? same.find(i => i.loader === h.loader) ?? (h.loader === 'vanilla' || h.loader === 'paper' ? same.find(i => i.loader === 'vanilla') ?? same[0] : undefined)
}
export const localAddress = (h: Host) => `127.0.0.1${h.host.port === 25565 ? '' : `:${h.host.port}`}`

/** Démarre ou arrête le serveur. */
export function HostPower({ host: h, run, small }: { host: Host; small?: boolean } & Pick<Shared, 'run'>) {
  const { status } = h.live, wait = status === 'preparing' || status === 'starting' || status === 'stopping', on = status !== 'stopped'
  const label = status === 'stopping' ? fr`Arrêt en cours…` : status === 'running' ? fr`Arrêter` : on ? STATUS[status] : fr`Démarrer`
  return <button className={`play${on ? ' stop' : ''}${small ? ' small' : ''}`} disabled={wait} onClick={() => run(() => on ? api.stopHost(h.id) : api.startHost(h.id))}
    aria-label={small ? `${label} : ${h.name}` : undefined} title={small ? label : undefined}>{wait ? <LoaderCircle className="spin" /> : on ? <Square /> : <Play />}{!small && label}</button>
}

/** Tes serveurs, en haut de la page Serveurs. */
export function HostList({ state, go, run, play }: Shared) {
  return <ul className="servers">{state.hosts.map(h => { const i = partner(h, state.instances), on = h.live.status === 'running'
    return <li key={h.id} data-online={on} className="hosted"><Emblem inst={h} size={60} />
      <button className="server-main" onClick={() => go({ page: 'host', id: h.id })}><strong className="clip">{h.name}</strong><p>{loaderName(h)} {h.mcVersion}</p><HostStatus host={h} /></button>
      <div className="server-count">{on && <><strong>{h.live.players.length}</strong><small>{h.live.players.length > 1 ? fr`joueurs` : fr`joueur`}</small></>}</div>
      <div className="server-join">{on ? <button className="primary" disabled={!i || state.running.includes(i.id)} title={i ? undefined : fr`Crée une instance en ${h.mcVersion} pour y jouer`} onClick={() => play(i!, undefined, localAddress(h))}><Play />{fr`Rejoindre`}</button> : <HostPower host={h} run={run} />}
        <button onClick={() => go({ page: 'host', id: h.id })}>{fr`Gérer`}</button></div><span /></li> })}</ul>
}

export function HostPage({ host: h, view, ...p }: Shared & { host: Host; view: { tab?: HostTab; focus?: string } }) {
  const { state, go, run, play } = p, { status } = h.live, on = status === 'running', live = status !== 'stopped', crash = state.crashes[h.id], search = state.searches[h.id], searching = !!search && search.status !== 'done'
  const [tab, setTab] = useState<HostTab>(view.tab ?? 'home')
  useEffect(() => { if (view.tab) setTab(view.tab) }, [view])
  const [moving, setMoving] = useState(false)
  const i = partner(h, state.instances), props = { ...p, host: h, live, on }
  const items: [HostTab, string][] = [['home', fr`Aperçu`], ['console', fr`Console`], ['players', fr`Joueurs`], ...(h.loader !== 'vanilla' ? [['content', h.loader === 'paper' ? fr`Plugins` : fr`Mods`] as [HostTab, string]] : []), ['worlds', fr`Mondes`], ['rules', fr`Règles`], ['settings', fr`Réglages`]]
  return <>
    <button className="link back" onClick={() => go({ page: 'servers', tab: 'mine' })}><ArrowLeft />{fr`Mes serveurs`}</button>
    <div className="host-head"><Emblem inst={h} size={72} /><div className="row-text"><h1 className="clip">{h.name}</h1>
      <p><button className="version" disabled={live} title={fr`Changer de version`} onClick={() => setMoving(true)}>{h.mcVersion} · {loaderName(h)}{h.loaderVersion && ` ${h.loaderVersion}`}<ChevronDown /></button><HostStatus host={h} /></p></div>
      <div className="actions">
        <button className="icon framed" title={fr`Ouvrir le dossier`} aria-label={fr`Ouvrir le dossier`} onClick={() => run(() => api.openFolder(h.id))}><FolderOpen /></button>
        {on && !searching && <button className="icon framed" title={fr`Redémarrer`} aria-label={fr`Redémarrer`} onClick={() => run(() => api.restartHost(h.id))}><RotateCw /></button>}
        {on && !searching && <button className="primary" disabled={!i || state.running.includes(i.id)} title={i ? undefined : fr`Crée une instance en ${h.mcVersion} pour y jouer`} onClick={() => play(i!, undefined, localAddress(h))}><Play />{fr`Rejoindre`}</button>}
        {!searching && <HostPower host={h} run={run} />}</div></div>
    <SearchCard {...p} inst={h} live={live} />
    {crash && <div className="crash" role="alert"><TriangleAlert /><div><strong>{crash.title}</strong>{crash.details.map(d => <p key={d}>{d}</p>)}
      {crash.mods?.map(m => h.content.some(c => c.file === m.file && c.enabled) && <button key={m.file} disabled={live} onClick={() => run(async () => { await api.toggleContent(h.id, 'mod', m.file, false); await api.startHost(h.id) })}><Play />{fr`Désactiver`}{' '}{m.title}{' '}{fr`et relancer`}</button>)}
      {!crash.mods?.length && <FindCulprit inst={h} state={state} run={run} live={live} />}
      <div className="actions">{tab !== 'console' && <button className="link" onClick={() => setTab('console')}>{fr`Voir la console`}</button>}<button className="link" onClick={() => p.report(h.id)}>{fr`Signaler le problème`}</button></div></div><button className="icon" aria-label={fr`Fermer`} onClick={() => api.dismissCrash(h.id)}><X /></button></div>}
    <Tabs value={tab} onChange={setTab} items={items} />
    {tab === 'home' && <Overview {...props} partner={i} />}
    {tab === 'console' && <Console {...props} />}
    {tab === 'players' && <Players {...props} />}
    {tab === 'content' && <Content {...p} inst={h} live={live} hosted focus={view.focus} />}
    {tab === 'worlds' && <HostWorlds {...props} />}
    {tab === 'rules' && <Rules {...props} />}
    {tab === 'settings' && <HostSettings {...props} />}
    {moving && <MoveDialog inst={h} close={() => setMoving(false)} say={p.say} />}
  </>
}
type Props = Shared & { host: Host; live: boolean; /** Ouvert : il reçoit les commandes. */ on: boolean }

function Overview({ host: h, on, live, run, say, state, invite, partner: i }: Props & { partner?: Instance }) {
  const [memory, setMemory] = useState<number | null>(null)
  const [max, setMax] = useState('')
  const [announcing, setAnnouncing] = useState(false)
  const [typed, setTyped] = useState(false)
  useEffect(() => { api.hostProps(h.id).then(o => setMax(o['max-players'] ?? '20'), () => {}) }, [h.id, on])
  useEffect(() => {
    if (!live) { setMemory(null); return }
    let alive = true
    const ask = () => { if (!document.hidden) api.hostMemory(h.id).then(m => { if (alive) setMemory(m) }, () => {}) }
    ask(); const t = setInterval(ask, 5000)
    return () => { alive = false; clearInterval(t) }
  }, [h.id, live])
  const { home, internet, problem, since, players, restarted } = h.live
  const copy = (a: string) => run(async () => { await navigator.clipboard.writeText(a); say(fr`Adresse copiée`) })
  const tell = (command: string, done: string) => run(async () => { await api.hostCommand(h.id, command); say(done) })
  const address = (icon: ReactNode, name: string, a: string | undefined, note: string) => <li>{icon}<div><small>{name}</small>{a ? <strong>{a}</strong> : <span>{note}</span>}</div>{a && <button onClick={() => copy(a)}><Copy />{fr`Copier`}</button>}</li>
  return <>
    {restarted && <p className="advice"><RotateCw /><span>{fr`Le serveur a planté à ${new Date(restarted.at).toLocaleTimeString(lang, { timeStyle: 'short' })}, Basalt l'a rouvert.`}{' '}{restarted.why}.</span></p>}
    <section className="figures"><div><small>{fr`Joueurs`}</small><strong>{on ? players.length : '–'}</strong><small>{max && fr`sur ${max} places`}</small></div>
      <div><small>{fr`Mémoire utilisée`}</small><strong>{memory ? gigas(memory) : '–'}</strong><small>{fr`sur ${gigas(h.memoryMb)} pour le jeu`}</small></div>
      <div><small>{fr`Ouvert depuis`}</small><strong>{live && since ? Date.now() - since < 60_000 ? fr`1 min` : duration((Date.now() - since) / 1000) : '–'}</strong><small>{!live && h.lastPlayed ? fr`dernière fois ${ago(h.lastPlayed)}` : ''}</small></div></section>
    <section className="panel"><h2>{fr`Rejoindre le serveur`}</h2>
      <ul className="addresses">{address(<House />, fr`Pour ceux qui sont chez toi`, home, fr`Cet ordinateur n'est connecté à aucun réseau.`)}
        {(h.host.internet || h.host.address) && address(<Globe />, fr`Pour tes amis, par Internet`, internet, problem ? fr`La box ne s'est pas ouverte.` : on ? fr`Ouverture de la box…` : fr`L'adresse s'affichera quand le serveur sera ouvert.`)}</ul>
      <label className="line"><span>{fr`Ouvrir à mes amis par Internet`}<small>{fr`Basalt demande à ta box de laisser entrer les joueurs, seulement pendant que le serveur est ouvert.`}</small></span><input type="checkbox" className="switch" checked={h.host.internet} onChange={e => { const internet = e.target.checked; void run(() => api.updateHost(h.id, { internet })) }} /></label>
      {h.host.internet && problem && <div className="advice" role="alert"><TriangleAlert /><div><strong>{problem}</strong>
        <ol><li>{fr`Sur la page de réglage de ta box, active l'UPnP, puis clique sur Réessayer.`}</li><li>{fr`Ou ouvre toi-même le port : ${h.host.port} en TCP, vers ${home?.split(':')[0] ?? fr`cet ordinateur`}. Saisis ensuite ton adresse publique ici.`}</li></ol>
        <div className="actions"><button onClick={() => run(() => api.updateHost(h.id, { internet: true }))}><RotateCw />{fr`Réessayer`}</button><button onClick={() => setTyped(true)}>{fr`Saisir l'adresse`}</button></div></div></div>}
      {h.host.internet && <Guests host={h} on={on} run={run} />}
      <div className="actions"><button disabled={!i || !(internet ?? home)} title={i ? undefined : fr`Crée une instance en ${h.mcVersion} pour y jouer`} onClick={() => invite(i!, h.id)}><UserPlus />{fr`Inviter un ami`}</button>
        {(h.host.internet || h.host.address) && !problem && <button className="link" onClick={() => setTyped(true)}>{fr`Utiliser une autre adresse`}</button>}</div></section>
    {on && <section className="panel"><h2>{fr`Actions rapides`}</h2><div className="actions wrap">
      <button onClick={() => tell('time set day', fr`Il fait jour`)}><Sun />{fr`Jour`}</button><button onClick={() => tell('time set night', fr`Il fait nuit`)}><Moon />{fr`Nuit`}</button>
      <button onClick={() => tell('weather clear', fr`Le ciel se dégage`)}><Sun />{fr`Beau temps`}</button><button onClick={() => tell('weather rain', fr`Il pleut`)}><CloudRain />{fr`Pluie`}</button>
      <button onClick={() => setAnnouncing(true)}><Megaphone />{fr`Écrire à tous`}</button><button onClick={() => run(async () => { await api.backupWorld(h.id, h.host.world); say(fr`Monde sauvegardé`) })}><Archive />{fr`Sauvegarder le monde`}</button></div></section>}
    {announcing && <Ask title={fr`Écrire à tous les joueurs`} label={fr`Message`} button={fr`Envoyer`} close={() => setAnnouncing(false)} done={t => tell(`say ${t}`, fr`Message envoyé`)} />}
    {typed && <Ask title={fr`Adresse pour tes amis`} label={fr`Adresse`} start={h.host.address} optional note={fr`Ton adresse publique, ou celle donnée par un service comme un nom de domaine. Laisse vide pour utiliser celle de la box.`} button={fr`Enregistrer`} close={() => setTyped(false)} done={address => run(() => api.updateHost(h.id, { address }))} />}
    {!live && !state.crashes[h.id] && !h.lastPlayed && <p className="note">{fr`Clique sur Démarrer : la première ouverture prend une minute ou deux, le temps de tout installer et de créer le monde.`}</p>}
  </>
}

/** Un serveur visible d'Internet est vite trouvé par des inconnus : on propose de le réserver aux invités. */
function Guests({ host: h, on, run }: Pick<Props, 'host' | 'on' | 'run'>) {
  const [closed, setClosed] = useState<boolean | null>(null)
  useEffect(() => { api.hostPlayers(h.id).then(p => setClosed(p.closed), () => {}) }, [h.id, on])
  if (closed !== false) return null
  return <p className="advice"><TriangleAlert /><span>{fr`N'importe qui peut entrer avec l'adresse. Tu peux réserver le serveur aux joueurs que tu invites.`}</span>
    <button onClick={() => run(async () => { await api.saveHostProps(h.id, { 'white-list': 'true' }); setClosed(true) })}>{fr`Réserver aux invités`}</button></p>
}

function Ask({ title, label, note, start = '', button, optional, close, done }: { title: string; label: string; note?: string; start?: string; button: string; optional?: boolean; close: () => void; done: (t: string) => Promise<boolean> }) {
  const [text, setText] = useState(start)
  return <Dialog title={title} close={close}><form onSubmit={e => { e.preventDefault(); void done(text.trim()).then(ok => { if (ok) close() }) }}>
    <label>{label}<input autoFocus value={text} maxLength={200} onChange={e => setText(e.target.value)} />{note && <small>{note}</small>}</label>
    <div className="actions end"><button className="primary" disabled={!optional && !text.trim()}>{button}</button></div></form></Dialog>
}

function Console({ host: h, live, on, run, say, report }: Props) {
  const [text, setText] = useState('')
  const past = useRef<string[]>([]), at = useRef(0)
  const send = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (t) void run(async () => { await api.hostCommand(h.id, t); past.current = [...past.current.filter(x => x !== t), t].slice(-50); at.current = past.current.length; setText('') })
  }
  const keys = (e: KeyboardEvent) => {
    const to = e.key === 'ArrowUp' ? at.current - 1 : e.key === 'ArrowDown' ? at.current + 1 : -1
    if (to < 0 || to > past.current.length) return
    e.preventDefault(); at.current = to; setText(past.current[to] ?? '')
  }
  return <><Logs id={h.id} say={say} report={report} empty={live ? fr`Le serveur se prépare…` : fr`Démarre le serveur pour voir ici ce qu'il écrit.`} />
    <form className="command" onSubmit={send}><span aria-hidden>/</span><input aria-label={fr`Commande`} placeholder={on ? fr`Commande, par exemple : gamemode creative Steve` : fr`Les commandes marchent quand le serveur est ouvert`} disabled={!on} spellCheck={false} autoCapitalize="off" value={text} onKeyDown={keys} onChange={e => setText(e.target.value.replace(/^\//, ''))} />
      <button className="primary" disabled={!on || !text.trim()}><Send />{fr`Envoyer`}</button>
      {h.live.status === 'stopping' && <button type="button" className="danger" title={fr`Ce qui n'est pas encore enregistré sera perdu`} onClick={() => run(() => api.stopHost(h.id, true))}>{fr`Forcer l'arrêt`}</button>}</form></>
}

function Players({ host: h, on, run, say }: Props) {
  const [p, setP] = useState<HostPlayers | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.hostPlayers(h.id).then(setP, () => {}), [h.id])
  const online = h.live.players, key = online.join()
  useEffect(() => { void load() }, [load, on, key])
  if (!p) return null
  const act = (action: PlayerAction, name: string, done: string) => { setBusy(true); return run(async () => { await api.hostPlayer(h.id, action, name); await load(); say(done) }).finally(() => setBusy(false)) }
  const has = (l: string[], n: string) => l.some(x => x.toLowerCase() === n.toLowerCase())
  const list = (names: string[], tools: (n: string) => ReactNode, note?: (n: string) => string | undefined) => <ul className="rows compact">{names.map(n => <li key={n}><div className="row-main"><span className="noicon"><UserRound /></span><span className="row-text"><strong className="clip">{n}{has(p.ops, n) && <Crown className="op" aria-label={fr`Opérateur`} />}</strong>{note?.(n) && <small className="clip">{note(n)}</small>}</span></div>{tools(n)}</li>)}</ul>
  const add = (label: string, button: string, fn: (n: string) => Promise<boolean>) => <AddPlayer label={label} button={button} known={p.known} busy={busy} add={fn} />
  return <div className="people">
    <section className="panel"><h2>{fr`En ligne`}</h2>{online.length ? list(online, n => <>
      <button disabled={busy} onClick={() => has(p.ops, n) ? act('deop', n, fr`${n} n'est plus opérateur`) : act('op', n, fr`${n} est opérateur`)}><Crown />{has(p.ops, n) ? fr`Retirer opérateur` : fr`Rendre opérateur`}</button>
      <button disabled={busy} onClick={() => act('kick', n, fr`${n} est expulsé`)}><LogOut />{fr`Expulser`}</button><button className="danger" disabled={busy} onClick={() => act('ban', n, fr`${n} est banni`)}><Ban />{fr`Bannir`}</button></>)
      : <p className="note">{on ? fr`Personne pour l'instant.` : fr`Le serveur est arrêté.`}</p>}</section>
    <section className="panel"><h2>{fr`Invités`}</h2>
      <label className="line"><span>{fr`Réserver le serveur aux invités`}<small>{fr`Les autres joueurs ne peuvent pas entrer. Les opérateurs passent toujours.`}</small></span><input type="checkbox" className="switch" disabled={busy} checked={p.closed} onChange={e => { const v = String(e.target.checked); void run(async () => { await api.saveHostProps(h.id, { 'white-list': v }); await load() }) }} /></label>
      {add(fr`Nom Minecraft du joueur à inviter`, fr`Ajouter`, n => act('allow', n, fr`${n} est invité`))}
      {list(p.whitelist, n => <button className="icon" disabled={busy} aria-label={fr`Retirer ${n}`} title={fr`Retirer`} onClick={() => act('disallow', n, fr`${n} n'est plus invité`)}><Trash2 /></button>)}</section>
    <section className="panel"><h2>{fr`Opérateurs`}</h2><p className="note">{fr`Ils peuvent utiliser toutes les commandes. Choisis des joueurs de confiance.`}</p>
      {add(fr`Nom Minecraft du futur opérateur`, fr`Ajouter`, n => act('op', n, fr`${n} est opérateur`))}
      {list(p.ops, n => <button className="icon" disabled={busy} aria-label={fr`Retirer ${n}`} title={fr`Retirer`} onClick={() => act('deop', n, fr`${n} n'est plus opérateur`)}><Trash2 /></button>)}</section>
    <section className="panel"><h2>{fr`Bannis`}</h2>{add(fr`Nom Minecraft du joueur à bannir`, fr`Bannir`, n => act('ban', n, fr`${n} est banni`))}
      {list(p.banned.map(b => b.name), n => <button disabled={busy} onClick={() => act('pardon', n, fr`${n} peut revenir`)}><Undo2 />{fr`Pardonner`}</button>, n => { const r = p.banned.find(b => b.name === n)?.reason; return r === 'Banned by an operator.' ? undefined : r })}</section>
  </div>
}
function AddPlayer({ label, button, known, busy, add }: { label: string; button: string; known: string[]; busy: boolean; add: (n: string) => Promise<boolean> }) {
  const [name, setName] = useState(''), id = useId()
  return <form className="command" onSubmit={e => { e.preventDefault(); void add(name.trim()).then(ok => { if (ok) setName('') }) }}><input aria-label={label} placeholder={label} list={id} spellCheck={false} maxLength={16} value={name} onChange={e => setName(e.target.value)} />
    <datalist id={id}>{known.map(k => <option key={k} value={k} />)}</datalist><button disabled={busy || !/^\w{1,16}$/.test(name.trim())}><Plus />{button}</button></form>
}

function HostWorlds({ host: h, live, on, run, say }: Props) {
  const [data, setData] = useState<{ worlds: World[]; backups: Backup[] } | null>(null)
  const [removing, setRemoving] = useState<World | null>(null)
  const load = useCallback(() => run(async () => setData(await api.worlds(h.id))), [h.id, run])
  useEffect(() => { void load() }, [load, live])
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); say(done) })
  if (!data) return null
  return <>{!data.worlds.length && <p className="note">{fr`Le monde sera créé à la première ouverture.`}</p>}
    <ul className="rows">{data.worlds.map(w => { const now = w.folder === h.host.world
      return <li key={w.folder}><div className="row-main"><Emblem inst={{ id: w.folder }} size={56} /><span className="row-text"><strong className="clip">{w.name}</strong><small className="clip">{now ? <><Check className="inline" />{fr`Monde du serveur`}</> : fr`dossier ${w.folder}`} · {ago(w.modified)}</small></span></div>
        {!now && <button disabled={live} onClick={() => act(() => api.updateHost(h.id, { world: w.folder }), fr`Le serveur ouvrira ${w.folder}`)}>{fr`Utiliser ce monde`}</button>}
        <button disabled={live && !(on && now)} onClick={() => act(() => api.backupWorld(h.id, w.folder), fr`${w.name} est sauvegardé`)}><Archive />{fr`Sauvegarder`}</button>
        <button className="icon" disabled={live} aria-label={fr`Supprimer ${w.name}`} title={fr`Supprimer`} onClick={() => setRemoving(w)}><Trash2 /></button></li> })}</ul>
    {live && <p className="note">{fr`Arrête le serveur pour changer de monde.`}</p>}
    {data.backups.length > 0 && <><h2>{fr`Sauvegardes`}</h2><ul className="rows compact">{data.backups.map(b => <li key={b.file}><div className="row-main"><span className="row-text"><strong className="clip">{b.world}</strong><small>{new Date(b.created).toLocaleString(lang, { dateStyle: 'long', timeStyle: 'short' })} · {fileSize(b.size)}{b.auto && fr` · automatique`}</small></span></div>
      <button onClick={() => act(() => api.restoreBackup(h.id, b.file), fr`Monde restauré à côté des autres`)}><Undo2 />{fr`Restaurer`}</button></li>)}</ul></>}
    {removing && <Dialog title={fr`Supprimer « ${removing.name} » ?`} close={() => setRemoving(null)}><p>{fr`Le monde ira dans la corbeille de ton ordinateur. Ses sauvegardes restent ici.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>{fr`Garder`}</button><button className="danger" onClick={() => { const w = removing; setRemoving(null); void act(() => api.deleteWorld(h.id, w.folder), fr`${w.name} est dans la corbeille`) }}>{fr`Supprimer`}</button></div></Dialog>}
  </>
}

type Rule = [rule: string, label: string, kind: 'bool' | [number, number], note?: string]
const RULES: Rule[] = [
  ['keepInventory', fr`Garder son inventaire en mourant`, 'bool'], ['doImmediateRespawn', fr`Revenir tout de suite après une mort`, 'bool'], ['fallDamage', fr`Dégâts de chute`, 'bool'], ['naturalRegeneration', fr`Retrouver sa vie en mangeant`, 'bool'], ['pvp', fr`Combats entre joueurs`, 'bool'],
  ['mobGriefing', fr`Les créatures abîment les blocs`, 'bool', fr`Coupé, les creepers explosent sans rien casser, mais les villageois ne cultivent plus.`], ['doMobSpawning', fr`Apparition des créatures`, 'bool'], ['doInsomnia', fr`Phantoms quand on ne dort pas`, 'bool'],
  ['doDaylightCycle', fr`Le jour et la nuit défilent`, 'bool'], ['doWeatherCycle', fr`La météo change`, 'bool'], ['playersSleepingPercentage', fr`Joueurs endormis pour passer la nuit`, [0, 100], fr`En pour cent. Avec 0, un seul joueur suffit.`], ['randomTickSpeed', fr`Vitesse de pousse des plantes`, [0, 100], fr`3 dans le jeu normal. Une grande valeur ralentit le serveur.`],
  ['showDeathMessages', fr`Annoncer les morts`, 'bool'], ['announceAdvancements', fr`Annoncer les progrès`, 'bool'],
]
/** Règles du monde : elles s'appliquent tout de suite, ou à la prochaine ouverture. */
function Rules({ host: h, on, live, run }: Props) {
  const [rules, setRules] = useState<Record<string, string> | null>()
  useEffect(() => { let alive = true; api.hostRules(h.id).then(r => { if (alive) setRules(r) }, () => { if (alive) setRules(null) }); return () => { alive = false } }, [h.id, h.host.world, on])
  if (rules === undefined) return <p className="note">{fr`Lecture des règles…`}</p>
  if (!rules || !Object.keys(rules).length) return <Empty title={fr`Règles du monde`}><p>{live ? fr`Elles s'afficheront quand le serveur sera ouvert.` : fr`Démarre le serveur une première fois : Basalt lira les règles que ta version propose.`}</p></Empty>
  const set = (k: string, v: string) => { const before = rules[k]; setRules(r => ({ ...r, [k]: v })); void run(() => api.setHostRule(h.id, k, v)).then(ok => { if (!ok) setRules(r => ({ ...r, [k]: before })) }) }
  return <><p className="note">{on ? fr`Un changement s'applique tout de suite, pour tout le monde.` : fr`Les changements s'appliqueront à la prochaine ouverture.`}</p>
    <div className="settings rules">{RULES.filter(([k]) => k in rules).map(([k, label, kind, note]) => kind === 'bool'
      ? <label key={k} className="line"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" className="switch" checked={rules[k] === 'true'} onChange={e => set(k, String(e.target.checked))} /></label>
      : <label key={k} className="line"><span>{label}{note && <small>{note}</small>}</span><input key={rules[k]} type="number" min={kind[0]} max={kind[1]} defaultValue={rules[k]} onBlur={e => { const v = e.target; if (v.value !== rules[k]) { if (v.value && v.validity.valid) set(k, v.value); else v.value = rules[k] } }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>)}</div></>
}

const MODES: [string, string][] = [['survival', fr`Survie`], ['creative', fr`Créatif`], ['adventure', fr`Aventure`], ['spectator', fr`Spectateur`]]
const LEVELS: [string, string][] = [['peaceful', fr`Paisible`], ['easy', fr`Facile`], ['normal', fr`Normal`], ['hard', fr`Difficile`]]
type Field = [key: string, label: string, kind: 'text' | 'bool' | [number, number] | [string, string][], note?: string]
const FIELDS: Field[] = [
  ['motd', fr`Message d'accueil`, 'text', fr`Affiché sous le nom du serveur dans le menu Multijoueur.`],
  ['max-players', fr`Nombre de places`, [1, 1000]], ['gamemode', fr`Mode de jeu`, MODES], ['difficulty', fr`Difficulté`, LEVELS],
  ['hardcore', fr`Mode extrême`, 'bool', fr`Un joueur qui meurt ne peut plus revenir en survie.`],
  ['pvp', fr`Combats entre joueurs`, 'bool'], ['allow-flight', fr`Autoriser le vol en survie`, 'bool', fr`Utile avec des mods qui font voler. Sinon, le serveur expulse le joueur.`],
  ['view-distance', fr`Distance d'affichage`, [3, 32], fr`En tronçons. Baisse-la si le serveur ralentit.`], ['simulation-distance', fr`Distance de simulation`, [3, 32], fr`Au-delà, les créatures et les cultures ne bougent plus.`],
  ['spawn-protection', fr`Zone protégée autour du point de départ`, [0, 500], fr`En blocs. Seuls les opérateurs peuvent y construire.`], ['enable-command-block', fr`Blocs de commande`, 'bool'],
]
const BASE = ['motd', 'max-players', 'gamemode', 'difficulty']

function PropField({ field: [k, label, kind, note], value, set }: { field: Field; value: string; set: (v: string) => void }) {
  if (kind === 'bool') return <label className="line"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" className="switch" checked={value === 'true'} onChange={e => set(String(e.target.checked))} /></label>
  return <label>{label}{kind === 'text' ? <input value={value} maxLength={200} onChange={e => set(e.target.value)} />
    : typeof kind[0] === 'number' ? <input type="number" name={k} required min={kind[0]} max={kind[1] as number} value={value} onChange={e => set(e.target.value)} />
    : <select value={value} onChange={e => set(e.target.value)}>{(kind as [string, string][]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}{note && <small>{note}</small>}</label>
}

function HostSettings({ host: h, live, on, state, run, say, go }: Props) {
  const mine = () => ({ name: h.name, memoryMb: h.memoryMb, jvmArgs: h.jvmArgs, autoBackup: !!h.autoBackup, port: String(h.host.port), instanceId: h.host.instanceId ?? '', restart: !!h.host.restart, backupEvery: h.host.backupEvery ?? 0, stopEmpty: h.host.stopEmpty ?? 0 })
  const [d, setD] = useState(mine)
  const [saved, setSaved] = useState<Record<string, string> | null>(null)
  const [props, setProps] = useState<Record<string, string>>({})
  const [stale, setStale] = useState(false)
  // Minecraft complète ce fichier à la première ouverture.
  useEffect(() => { api.hostProps(h.id).then(o => { setSaved(o); setProps(o) }, () => {}) }, [h.id, on])
  useEffect(() => { if (!live) setStale(false) }, [live])
  if (!saved) return null
  const set = (k: string) => (v: string) => setProps(o => ({ ...o, [k]: v }))
  const patch = Object.fromEntries(Object.entries(props).filter(([k, v]) => saved[k] !== v)), dirty = Object.keys(patch).length > 0 || JSON.stringify(d) !== JSON.stringify(mine())
  const shown = FIELDS.filter(([k]) => k in props || BASE.includes(k)), others = Object.keys(saved).filter(k => k !== 'white-list' && k !== 'level-seed' && !FIELDS.some(f => f[0] === k)).sort()
  const save = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      if (Number(d.port) !== h.host.port) await api.updateHost(h.id, { port: Number(d.port) })
      const { instanceId, restart, backupEvery, stopEmpty } = d
      await api.updateHost(h.id, { instanceId, restart, backupEvery, stopEmpty })
      await api.updateInstance(h.id, { name: d.name, memoryMb: d.memoryMb, jvmArgs: d.jvmArgs, autoBackup: d.autoBackup })
      if (Object.keys(patch).length) { await api.saveHostProps(h.id, patch); setSaved(props) }
      const { restart: _, backupEvery: __, stopEmpty: ___, instanceId: ____, ...slow } = d, old = mine()
      if (live && (Object.keys(patch).length || Object.entries(slow).some(([k, v]) => old[k as keyof typeof old] !== v))) setStale(true)
      say(fr`Réglages enregistrés`)
    })
  }
  const same = state.instances.filter(i => i.mcVersion === h.mcVersion)
  return <><div className="options"><form className="settings" onSubmit={save}>
      <label>{fr`Nom`}<input required value={d.name} maxLength={60} onChange={e => setD({ ...d, name: e.target.value })} /></label>
      {shown.map(f => <PropField key={f[0]} field={f} value={props[f[0]] ?? ''} set={set(f[0])} />)}
      <Memory value={d.memoryMb} max={state.totalMemoryMb} onChange={memoryMb => setD({ ...d, memoryMb })} />
      <label><span className="helped">{fr`Port`}<Help word="port" /></span><input type="number" min={1024} max={65535} required disabled={live} value={d.port} onChange={e => setD({ ...d, port: e.target.value })} /><small>{fr`25565 est celui de Minecraft : les joueurs n'ont pas à l'écrire dans l'adresse.`}</small></label>
      {same.length > 0 && <label>{fr`Instance pour y jouer`}<select value={d.instanceId} onChange={e => setD({ ...d, instanceId: e.target.value })}><option value="">{fr`Choisie par Basalt`}</option>{same.map(i => <option key={i.id} value={i.id}>{i.name} ({loaderName(i)})</option>)}</select></label>}
      <h2>{fr`Tout seul`}</h2>
      <label className="line"><span>{fr`Rouvrir le serveur s'il plante`}<small>{fr`Basalt abandonne après trois plantages en un quart d'heure.`}</small></span><input type="checkbox" className="switch" checked={d.restart} onChange={e => setD({ ...d, restart: e.target.checked })} /></label>
      <label>{fr`Sauvegarder pendant le jeu`}<select value={d.backupEvery} onChange={e => setD({ ...d, backupEvery: +e.target.value })}><option value={0}>{fr`Jamais`}</option><option value={15}>{fr`Tous les quarts d'heure`}</option><option value={30}>{fr`Toutes les demi-heures`}</option><option value={60}>{fr`Toutes les heures`}</option><option value={180}>{fr`Toutes les 3 heures`}</option></select><small>{fr`Seulement si quelqu'un a joué. Les joueurs ne sont pas coupés.`}</small></label>
      <label>{fr`Fermer le serveur quand il n'y a plus personne`}<select value={d.stopEmpty} onChange={e => setD({ ...d, stopEmpty: +e.target.value })}><option value={0}>{fr`Jamais`}</option><option value={5}>{fr`Après 5 minutes`}</option><option value={15}>{fr`Après un quart d'heure`}</option><option value={30}>{fr`Après une demi-heure`}</option><option value={60}>{fr`Après une heure`}</option></select></label>
      <label className="line"><span>{fr`Sauvegarder le monde avant chaque ouverture`}<small>{fr`Garde les 5 dernières sauvegardes automatiques de chaque monde.`}</small></span><input type="checkbox" className="switch" checked={d.autoBackup} onChange={e => setD({ ...d, autoBackup: e.target.checked })} /></label>
      <details><summary>{fr`Réglages avancés`}</summary><div className="settings">
        <label><span className="helped">{fr`Arguments Java`}<Help word="java" /></span><input value={d.jvmArgs} spellCheck={false} placeholder="-XX:+UseZGC" onChange={e => setD({ ...d, jvmArgs: e.target.value })} /><small>{fr`Pour les utilisateurs avancés. Laisse vide en cas de doute.`}</small></label>
        {others.map(k => <label key={k}><code>{k}</code>{/^(true|false)$/.test(saved[k]) ? <select value={props[k]} onChange={e => set(k)(e.target.value)}><option value="true">{fr`Oui`}</option><option value="false">{fr`Non`}</option></select> : <input spellCheck={false} value={props[k] ?? ''} onChange={e => set(k)(e.target.value)} />}</label>)}</div></details>
      <div className="actions sticky"><button className="primary" disabled={!dirty}>{fr`Enregistrer`}</button>{stale && on && <><small>{fr`Redémarre pour appliquer.`}</small><button type="button" onClick={() => run(() => api.restartHost(h.id))}><RotateCw />{fr`Redémarrer`}</button></>}</div>
    </form>
    <div className="manage"><button onClick={() => run(() => api.chooseIcon(h.id))}>{fr`Choisir une icône`}</button><button onClick={() => run(() => api.openFolder(h.id))}><FolderOpen />{fr`Ouvrir le dossier`}</button>
      <button className="danger" disabled={live} onClick={() => run(async () => { if (await api.deleteHost(h.id)) go({ page: 'servers', tab: 'mine' }) })}><Trash2 />{fr`Supprimer le serveur`}</button></div></div></>
}

const EULA = 'https://aka.ms/MinecraftEULA'
/** Crée un serveur, à partir d'une instance ou de zéro. */
export function CreateHost({ state, run, go, close, from: first = '' }: Shared & { close: () => void; from?: string }) {
  const [from, setFrom] = useState(first)
  const [name, setName] = useState('')
  const [versions, setVersions] = useState<GameVersion[]>([])
  const [mc, setMc] = useState('')
  const [loader, setLoader] = useState<Loader>('vanilla')
  const [plugins, setPlugins] = useState(false)
  const [builds, setBuilds] = useState<LoaderVersion[] | null>(null)
  const [worlds, setWorlds] = useState<World[]>([])
  const [world, setWorld] = useState('')
  const [seed, setSeed] = useState('')
  const [props, setProps] = useState<Record<string, string>>({ 'max-players': '10', gamemode: 'survival', difficulty: 'normal' })
  const [memoryMb, setMemory] = useState(Math.min(4096, Math.max(2048, Math.floor(state.totalMemoryMb / 4 / 512) * 512)))
  const [eula, setEula] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void run(async () => { const v = (await api.gameVersions()).filter(v => v.type === 'release'); setVersions(v.slice(0, v.findIndex(x => x.id === '1.7.10') + 1 || undefined)); setMc(v[0].id) }) }, [run])
  const src = state.instances.find(i => i.id === from), version = src?.mcVersion ?? mc, kind: Loader = src ? src.loader === 'vanilla' && plugins ? 'paper' : src.loader : loader, picked = !src || kind === 'paper'
  useEffect(() => { setWorlds([]); setWorld(''); if (from) api.worlds(from).then(w => setWorlds(w.worlds), () => {}) }, [from])
  useEffect(() => {
    setBuilds(null)
    if (!picked || kind === 'vanilla' || !version) return
    let alive = true
    api.loaderVersions(kind, version).then(b => { if (alive) setBuilds(b) }, () => { if (alive) setBuilds([]) })
    return () => { alive = false }
  }, [kind, version, picked])
  const missing = picked && kind !== 'vanilla' && builds?.length === 0
  const field = (k: string) => { const f = FIELDS.find(f => f[0] === k)!; return <PropField field={f} value={props[k]} set={v => setProps(o => ({ ...o, [k]: v }))} /> }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const title = name.trim() || fr`Mon serveur`
    await run(async () => {
      const h = await api.createHost({ name: title, mcVersion: version, loader: kind, loaderVersion: src?.loaderVersion, from: src?.id, world: world || undefined, seed: world ? undefined : seed, memoryMb, props: { motd: title, ...props }, eula })
      close(); go({ page: 'host', id: h.id })
      await api.startHost(h.id)
    })
    setBusy(false)
  }
  return <Dialog title={fr`Créer un serveur`} close={close} steady><form onSubmit={submit}>
    <label>{fr`Nom`}<input autoFocus value={name} maxLength={60} placeholder={fr`Mon serveur`} onChange={e => setName(e.target.value)} /></label>
    <label>{fr`Partir de`}<select value={from} onChange={e => setFrom(e.target.value)}><option value="">{fr`Un serveur tout neuf`}</option>{state.instances.map(i => <option key={i.id} value={i.id}>{i.name} ({loaderName(i)} {i.mcVersion})</option>)}</select>
      {src && <small>{src.loader === 'vanilla' ? fr`Même version que ton instance.` : fr`Même version, avec les mods de ton instance. Ceux qui ne servent qu'à l'affichage sont laissés de côté.`}</small>}</label>
    {src ? <label>{fr`Monde`}<select value={world} onChange={e => setWorld(e.target.value)}><option value="">{fr`Nouveau monde`}</option>{worlds.map(w => <option key={w.folder} value={w.folder}>{w.name}</option>)}</select>{world && <small>{fr`Il est copié : ton monde solo ne change pas.`}</small>}</label>
      : <><label>{fr`Version de Minecraft`}<select value={mc} onChange={e => setMc(e.target.value)}>{versions.map(v => <option key={v.id}>{v.id}</option>)}</select></label>
        <fieldset><legend><span className="helped">{fr`Mods`}<Help word={loader === 'paper' ? 'plugin' : 'loader'} /></span></legend><div className="segments">{[...LOADERS.slice().reverse(), PAPER].map(([l, label]): [Loader, string] => [l, l === 'paper' ? fr`Plugins` : label]).map(([l, label]) => <label key={l}><input type="radio" name="hostloader" checked={loader === l} onChange={() => setLoader(l)} />{label}</label>)}</div></fieldset>
      </>}
    {src?.loader === 'vanilla' && <label className="line"><span>{fr`Pouvoir ajouter des plugins`}</span><input type="checkbox" className="switch" checked={plugins} onChange={e => setPlugins(e.target.checked)} /></label>}
    {kind === 'paper' && !missing && <p className="note">{fr`Le serveur utilise Paper : protections, économie, commandes comme /home… Tes joueurs n'ont rien à installer.`}</p>}
    {missing && <p className="error" role="alert">{loaderName({ loader: kind })}{' '}{fr`n'est pas disponible pour Minecraft`}{' '}{version}.</p>}
    <div className="trio">{field('gamemode')}{field('difficulty')}{field('max-players')}</div>
    <details><summary>{fr`Plus d'options`}</summary><div className="settings">{!world && <label><span className="helped">{fr`Graine du monde`}<Help word="seed" /></span><input value={seed} maxLength={100} placeholder={fr`Au hasard`} onChange={e => setSeed(e.target.value)} /></label>}<Memory value={memoryMb} max={state.totalMemoryMb} onChange={setMemory} /></div></details>
    <label className="check"><input type="checkbox" required checked={eula} onChange={e => setEula(e.target.checked)} /><span>{fr`J'accepte le contrat d'utilisation de Minecraft.`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal(EULA))}>{fr`Le lire`}</button></span></label>
    <div className="actions end"><button className="primary" disabled={busy || !eula || !version || missing}><Rack />{busy ? fr`Création…` : fr`Créer et démarrer`}</button></div>
  </form></Dialog>
}
