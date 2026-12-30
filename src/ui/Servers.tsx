import { Bell, Download, Pencil, Play, Plus, RefreshCw, Server as Rack, Trash2, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { fr, lang } from '../shared/i18n'
import type { Instance, Server, ServerStatus } from '../shared/types'
import { arrange } from './arrange'
import { Dialog, Empty, loaderName, Tabs, type Shared } from './common'
import { CreateHost, HostList } from './Host'
import { api } from './lib'

/** L'instance choisie, sinon une qui a la version annoncée par le serveur, sinon la dernière jouée. */
export function fit(s: Server, instances: Instance[], status?: ServerStatus): Instance | undefined {
  const recent = [...instances].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)), said: string[] = status?.version?.match(/\d+(\.\d+)+/g) ?? []
  return instances.find(i => i.id === s.instanceId) ?? recent.find(i => said.includes(i.mcVersion)) ?? recent[0]
}
const number = (n = 0) => n.toLocaleString(lang)

/** Serveurs préférés : qui est en ligne, et un bouton pour les rejoindre dans la bonne instance. */
export function ServersPage({ tab: first, ...p }: Shared & { tab?: 'play' | 'mine' }) {
  const { state, run, say, play, invite } = p
  const [creating, setCreating] = useState(false)
  const [servers, setServers] = useState<Server[] | null>(null)
  const [chosen, setTab] = useState(first)
  useEffect(() => { if (first) setTab(first) }, [first])
  const [seen, setSeen] = useState<Record<string, ServerStatus>>({})
  const [asking, setAsking] = useState(false)
  const [editing, setEditing] = useState<Partial<Server> | null>(null)
  const [removing, setRemoving] = useState<Server | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const load = useCallback(() => run(async () => setServers(await api.servers())), [run])
  useEffect(() => { void load() }, [load])
  const list = servers?.map(s => s.address).join('\n')
  const ask = useCallback(async () => {
    if (!list) return
    setAsking(true)
    await Promise.all(list.split('\n').map(async a => { const r = await api.pingServer(a).catch(() => ({ online: false })); if (alive.current) setSeen(s => ({ ...s, [a]: r })) }))
    if (alive.current) setAsking(false)
  }, [list])
  useEffect(() => { void ask(); const t = setInterval(() => { if (!document.hidden) void ask() }, 60_000); return () => clearInterval(t) }, [ask])

  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); await load() })
  const take = () => act(async () => { const n = await api.takeServers(); say(n > 1 ? fr`${n} serveurs repris de Minecraft` : n ? fr`1 serveur repris de Minecraft` : fr`Aucun nouveau serveur dans tes instances`) })
  if (!servers) return null
  // Qui n'a que son propre serveur arrive directement dessus.
  const tab = chosen ?? (!servers.length && state.hosts.length ? 'mine' : 'play')
  const create = <button className="primary" onClick={() => setCreating(true)}><Rack />{fr`Créer un serveur`}</button>, hosts = state.hosts.length > 0
  const add = <button className="primary" onClick={() => setEditing({})}><Plus />{fr`Ajouter un serveur`}</button>
  const taking = <button onClick={take}><Download />{fr`Reprendre ceux de Minecraft`}</button>
  return <><div className="head"><h1>{fr`Serveurs`}</h1>{(tab === 'mine' ? hosts : servers.length > 0) && <div className="actions">{tab === 'mine' ? create : <>
       <button className="icon framed" aria-label={fr`Actualiser`} title={fr`Actualiser`} disabled={asking} onClick={() => ask()}><RefreshCw className={asking ? 'spin' : undefined} /></button>{taking}{add}</>}</div>}</div>
    <Tabs items={[['play', fr`Où je joue`], ['mine', state.hosts.length > 1 ? fr`Mes serveurs` : fr`Mon serveur`]]} value={tab} onChange={setTab} />
    {tab === 'mine' ? hosts ? <HostList {...p} /> : <Empty title={fr`Ouvre ton propre serveur`}><p>{fr`Il tourne sur cet ordinateur, avec ou sans mods. Tes amis te rejoignent quand il est ouvert.`}</p>{create}</Empty>
      : !servers.length ? <Empty title={fr`Aucun serveur`}><p>{fr`Ajoute les serveurs où tu joues : tu verras qui est en ligne, et tu les rejoindras en un clic.`}</p><div className="actions">{add}{taking}</div></Empty>
      : <ul className="servers">{servers.map(s => {
        const r = seen[s.address], i = fit(s, state.instances, r), busy = !!i && state.running.includes(i.id)
        return <li key={s.id} data-online={r?.online}>
          {r?.icon ? <img src={r.icon} alt="" width={60} height={60} /> : <span className="noicon"><Rack /></span>}
          <div className="server-main"><strong className="server-name"><span className="clip">{s.name}</span>{(s.alertOpen || s.alertPlayers) && <Bell aria-label={fr`Alertes activées`} />}</strong>
            <p title={r?.motd}>{!r ? fr`Connexion au serveur…` : r.online ? r.motd || s.address : fr`Hors ligne, ou injoignable depuis ta connexion`}</p>
            <small className="clip">{s.address}{r?.version && ` · ${r.version}`}</small></div>
          <div className="server-count">{r?.online && <><strong><i className="live" />{number(r.players)}</strong><small>{r.max ? fr`sur ${number(r.max)} joueurs` : fr`en ligne`}</small><small>{r.ping} ms</small></>}</div>
          <div className="server-join">
            {i ? <><select aria-label={fr`Instance pour ${s.name}`} value={i.id} onChange={e => { const instanceId = e.target.value; void act(() => api.saveServer({ id: s.id, instanceId })) }}>{arrange(state.instances, state.settings.order).map(x => <option key={x.id} value={x.id}>{x.name} ({loaderName(x)} {x.mcVersion})</option>)}</select>
              <button className="primary" disabled={busy} onClick={() => play(i, undefined, s.address)}><Play />{busy ? fr`Jeu en cours` : fr`Rejoindre`}</button></> : <small>{fr`Crée une instance pour le rejoindre.`}</small>}</div>
          <div className="server-tools">{i && <button className="icon" aria-label={fr`Inviter un ami sur ${s.name}`} title={fr`Inviter un ami`} onClick={() => invite(i, s.id)}><UserPlus /></button>}<button className="icon" aria-label={fr`Modifier ${s.name}`} title={fr`Modifier`} onClick={() => setEditing(s)}><Pencil /></button>
            <button className="icon" aria-label={fr`Retirer ${s.name}`} title={fr`Retirer`} onClick={() => setRemoving(s)}><Trash2 /></button></div></li>
      })}</ul>}
    {creating && <CreateHost {...p} close={() => setCreating(false)} />}
    {editing && <Edit server={editing} close={() => setEditing(null)} save={async o => { if (await act(() => api.saveServer(o))) setEditing(null) }} />}
    {removing && <Dialog title={fr`Retirer ${removing.name} ?`} close={() => setRemoving(null)}><p>{fr`Il quitte cette page. La liste de Minecraft ne change pas.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(null)}>{fr`Garder`}</button><button className="primary" onClick={() => { const { id } = removing; setRemoving(null); void act(() => api.removeServer(id)) }}>{fr`Retirer`}</button></div></Dialog>}
  </>
}

function Edit({ server, save, close }: { server: Partial<Server>; close: () => void; save: (o: Partial<Server>) => Promise<void> }) {
  const [name, setName] = useState(server.name ?? '')
  const [address, setAddress] = useState(server.address ?? '')
  const [open, setOpen] = useState(!!server.alertOpen)
  const [players, setPlayers] = useState(server.alertPlayers ? String(server.alertPlayers) : '')
  const submit = (e: FormEvent) => { e.preventDefault(); void save({ id: server.id, name, address, alertOpen: open, alertPlayers: Number(players) || undefined }) }
  return <Dialog title={server.id ? fr`Modifier le serveur` : fr`Ajouter un serveur`} close={close}><form onSubmit={submit}>
    <label>{fr`Adresse`}<input autoFocus required value={address} spellCheck={false} placeholder={fr`play.exemple.fr`} onChange={e => setAddress(e.target.value)} /></label>
    <label>{fr`Nom`}<input value={name} maxLength={40} placeholder={address || fr`Facultatif`} onChange={e => setName(e.target.value)} /></label>
    <fieldset className="alerts"><legend>{fr`Me prévenir`}</legend>
      <label className="line"><span>{fr`Quand il rouvre`}</span><input type="checkbox" className="switch" checked={open} onChange={e => setOpen(e.target.checked)} /></label>
      <label className="line"><span>{fr`À partir de ce nombre de joueurs`}</span><input type="number" min={1} max={100000} placeholder={fr`Jamais`} value={players} onChange={e => setPlayers(e.target.value)} /></label>
      <small>{fr`Basalt vérifie toutes les 2 minutes tant qu'il est ouvert, sauf pendant une partie.`}</small></fieldset>
    <div className="actions end"><button className="primary" disabled={!address.trim()}>{server.id ? fr`Enregistrer` : fr`Ajouter`}</button></div></form></Dialog>
}
