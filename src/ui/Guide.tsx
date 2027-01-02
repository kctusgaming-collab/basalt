import { ArrowLeft, Boxes, Check, FolderInput, Layers, Mountain, Puzzle } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { Instance } from '../shared/types'
import { Dialog, type Shared } from './common'
import { Help } from './Help'
import { api } from './lib'

type Way = 'mods' | 'plain'
/** Accompagne un nouveau joueur : il dit comment il veut jouer, Basalt choisit le reste. */
export function Guide({ run, go, say, close, onImport, onCreate, onTransfer }: Shared & { close: () => void; onTransfer: () => void; onImport: () => void; onCreate: () => void }) {
  const [way, setWay] = useState<Way>()
  const [mc, setMc] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const look = async (w: Way) => {
    setWay(w); setMc(''); setOffline(false)
    if (!await run(async () => setMc(await api.easyVersion(w === 'mods')))) setOffline(true)
  }
  const choices: [ReactNode, string, string, () => void][] = [
    [<Puzzle />, fr`Avec des mods`, fr`Tu choisis les ajouts que tu veux, un par un.`, () => look('mods')],
    [<Mountain />, fr`Sans mods`, fr`Le Minecraft normal, dans sa dernière version.`, () => look('plain')],
    [<Boxes />, fr`Avec un modpack`, fr`Une aventure toute prête, avec ses mods déjà réglés.`, () => { close(); go({ page: 'discover', kind: 'modpack' }); say(fr`Clique sur Installer : Basalt crée l'instance pour toi`) }],
    [<FolderInput />, fr`J'ai déjà un launcher`, fr`Reprends tes instances et tes mondes d'un autre launcher.`, () => { close(); onImport() }],
  ]
  const create = (e: FormEvent) => {
    e.preventDefault(); setBusy(true)
    void run(async () => {
      const loader = way === 'mods' ? 'fabric' : 'vanilla'
      const i: Instance = await api.createInstance({ name: name.trim() || (way === 'mods' ? fr`Mon jeu avec mods` : fr`Mon Minecraft`), mcVersion: mc, loader })
      close()
      if (way === 'mods') { go({ page: 'discover', kind: 'mod', target: i.id }); say(fr`« ${i.name} » est prête. Ajoute les mods qui te plaisent.`) }
      else { go({ page: 'instance', id: i.id }); say(fr`« ${i.name} » est prête. Clique sur Jouer.`) }
    }).finally(() => setBusy(false))
  }
  if (!way) return <Dialog title={fr`Comment veux-tu jouer ?`} close={close}>
    <p>{fr`Basalt s'occupe du reste. Tu pourras tout changer plus tard.`}</p>
    <div className="choices">{choices.map(([icon, title, text, act]) => <button key={title} onClick={act}>{icon}<span><strong>{title}</strong><small>{text}</small></span></button>)}</div>
    <p className="note">{fr`Tu changes d'ordinateur ?`}{' '}<button className="link" onClick={onTransfer}>{fr`Reprendre tout mon Basalt`}</button></p>
  </Dialog>
  return <Dialog key="last" title={way === 'mods' ? fr`Avec des mods` : fr`Sans mods`} close={close}><form onSubmit={create}>
    <label>{fr`Donne-lui un nom`}<input autoFocus value={name} maxLength={60} placeholder={way === 'mods' ? fr`Mon jeu avec mods` : fr`Mon Minecraft`} onChange={e => setName(e.target.value)} /></label>
    {offline ? <p className="error" role="alert">{fr`Basalt n'arrive pas à lire la liste des versions. Vérifie ta connexion à Internet.`}{' '}<button type="button" className="link" onClick={() => look(way)}>{fr`Réessayer`}</button></p>
      : <ul className="chosen">
        <li><Check /><span><strong>{mc ? fr`Minecraft ${mc}` : fr`Recherche de la version…`}</strong><small>{way === 'mods' ? fr`La version récente avec beaucoup de mods.` : fr`La dernière version du jeu.`}</small></span></li>
        {way === 'mods' && <li><Check /><span><strong className="helped">Fabric<Help word="loader" /></strong><small>{fr`Pour faire marcher les mods.`}</small></span></li>}
        <li><Layers /><span><strong className="helped">{fr`Rangé dans une instance`}<Help word="instance" /></strong><small>{fr`À part de tes autres jeux et mondes.`}</small></span></li></ul>}
    <div className="actions end"><button type="button" onClick={() => setWay(undefined)}><ArrowLeft />{fr`Retour`}</button><button type="button" onClick={() => { close(); onCreate() }}>{fr`Choisir moi-même`}</button><button className="primary" disabled={!mc || busy}>{busy ? fr`Création…` : fr`Créer`}</button></div>
  </form></Dialog>
}
