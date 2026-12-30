import { UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Host, Instance, Server } from '../shared/types'
import { Dialog, loaderName, Tabs, type Shared } from './common'
import { api } from './lib'
import { LiveForm } from './Live'

/** Adresse qui ne mène nulle part hors de la maison du joueur. */
export const homeOnly = (a: string) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.local(:|$)/i.test(a)

/** Prépare le fichier à envoyer à un ami : l'instance, et le serveur où se retrouver. */
export function InviteDialog({ inst, server, hosts, run, say, close }: Pick<Shared, 'run' | 'say'> & { inst: Instance; server?: string; hosts: Host[]; close: () => void }) {
  const [servers, setServers] = useState<Server[]>(() => hosts.flatMap(h => { const address = h.live.internet ?? h.live.home; return address ? [{ id: h.id, name: h.name, address, instanceId: h.host.instanceId }] : [] }))
  const [pick, setPick] = useState(server ?? '')
  const [busy, setBusy] = useState(false)
  const [way, setWay] = useState<'once' | 'live'>(inst.share ? 'live' : 'once')
  useEffect(() => { api.servers().then(l => { setServers(mine => [...mine, ...l]); if (server === undefined) setPick(l.find(s => s.instanceId === inst.id)?.id ?? '') }, () => {}) }, [inst.id, server])
  const chosen = servers.find(s => s.id === pick)
  const make = async () => {
    setBusy(true)
    let done = false
    if (await run(async () => { done = await api.invite(inst.id, pick || undefined) }) && done) { say(fr`Invitation prête : envoie ce fichier à ton ami`); close() }
    setBusy(false)
  }
  return <Dialog title={fr`Inviter un ami`} close={close} steady>
    <Tabs items={[['once', fr`Envoyer une fois`], ['live', fr`Garder à jour`]]} value={way} onChange={setWay} />
    {way === 'live' && <LiveForm inst={inst} serverId={pick || undefined} />}
    {way === 'once' && <><p>{fr`Basalt crée un fichier avec ${inst.name} (${loaderName(inst)} ${inst.mcVersion}) et ses mods. Ton ami l'ouvre dans son Basalt, et tout s'installe.`}</p>
    <form onSubmit={e => { e.preventDefault(); void make() }}>
      <label>{fr`Serveur où vous retrouver`}<select value={pick} onChange={e => setPick(e.target.value)}><option value="">{fr`Aucun`}</option>{servers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {chosen && homeOnly(chosen.address) ? <small data-warn>{fr`Cette adresse ne marche que chez toi. Ton ami ne pourra pas rejoindre ce serveur depuis chez lui.`}</small> : !servers.length && <small>{fr`Ajoute un serveur dans la page Serveurs pour le mettre dans l'invitation.`}</small>}</label>
      <small>{fr`Tes mondes, tes touches et ton compte n'y sont pas.`}</small>
      <div className="actions end"><button className="primary" disabled={busy}><UserPlus />{busy ? fr`Création…` : fr`Créer l'invitation`}</button></div></form></>}
  </Dialog>
}
