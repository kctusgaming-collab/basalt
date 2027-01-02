import { Download, LoaderCircle, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { TransferCard, TransferItem } from '../shared/types'
import { Dialog, type Shared } from './common'
import { ago, api, fileSize } from './lib'

type Base = Pick<Shared, 'run' | 'say'> & { close: () => void }
const label = (i: TransferItem): [string, string] => i.kind === 'projects' ? [fr`Mods perso`, fr`Tes projets et toutes leurs versions.`] : i.kind === 'skins' ? [fr`Skins`, fr`Ta collection.`]
  : i.kind === 'prefs' ? [fr`Listes et réglages`, fr`Listes de mods, serveurs, temps de jeu, apparence.`] : [i.name, i.kind === 'host' ? fr`Ton serveur` : fr`Instance, avec ses mondes et ses captures`]

/** Cases à cocher, partagées par l'export et l'import. */
function Choice({ items, off, setOff, backups, setBackups }: { items: TransferItem[]; off: string[]; setOff: (l: string[]) => void; backups: boolean; setBackups: (v: boolean) => void }) {
  const saved = items.filter(i => !off.includes(i.id)).reduce((n, i) => n + i.backups, 0)
  return <><ul className="rows compact versions">{items.map(i => { const [name, text] = label(i); return <li key={i.id}><label className="row-main check"><input type="checkbox" checked={!off.includes(i.id)} onChange={e => setOff(e.target.checked ? off.filter(x => x !== i.id) : [...off, i.id])} />
    <span className="row-text"><strong className="clip">{name}</strong><small className="clip">{i.here ? fr`Déjà dans ce Basalt. Cochée, elle arrive en double.` : text}</small></span></label>{i.size > 0 && <span>{fileSize(i.size)}</span>}</li> })}</ul>
    {items.some(i => i.backups > 0) && <label className="line"><span>{fr`Prendre aussi les sauvegardes des mondes`}<small>{fr`Les mondes eux-mêmes sont toujours pris.`}{saved > 0 && ` + ${fileSize(saved)}`}</small></span><input type="checkbox" className="switch" checked={backups} onChange={e => setBackups(e.target.checked)} /></label>}</>
}
const sizeOf = (items: TransferItem[], off: string[], backups: boolean) => items.filter(i => !off.includes(i.id)).reduce((n, i) => n + i.size + (backups ? i.backups : 0), 0)

export function ExportDialog({ run, say, close }: Base) {
  const [items, setItems] = useState<TransferItem[] | null>(null)
  const [off, setOff] = useState<string[]>([])
  const [backups, setBackups] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void run(async () => setItems(await api.transferable())) }, [run])
  const start = async () => { setBusy(true); await run(async () => { if (await api.exportAll(items!.filter(i => !off.includes(i.id)).map(i => i.id), backups)) { close(); say(fr`Ton Basalt est dans le fichier. Copie-le sur l'autre ordinateur.`) } }); setBusy(false) }
  return <Dialog title={fr`Emporter tout mon Basalt`} close={close}><div className="transfer">
    <p>{fr`Basalt met tout dans un seul fichier. Sur l'autre ordinateur, Mac ou Windows, installe Basalt puis importe ce fichier.`}</p>
    {!items ? <div className="looking"><LoaderCircle className="spin" />{fr`Calcul en cours…`}</div> : <Choice {...{ items, off, setOff, backups, setBackups }} />}
    <small>{fr`Ton compte et tes clés n'y sont pas : tu te reconnecteras là-bas. Garde ce fichier pour toi, il contient tes mondes et les réglages de tes mods.`}</small>
    <div className="actions end">{items && <small className="note">{fr`Environ ${fileSize(sizeOf(items, off, backups))}`}</small>}<button className="primary" disabled={busy || !items || items.length === off.length} onClick={start}>{busy ? <LoaderCircle className="spin" /> : <Upload />}{busy ? fr`Export en cours…` : fr`Créer le fichier`}</button></div></div></Dialog>
}

export function RestoreDialog({ card, run, say, close }: Base & { card: TransferCard }) {
  // Ce qui est déjà là n'est pas repris deux fois, sauf si le joueur le demande.
  const [off, setOff] = useState<string[]>(card.items.filter(i => i.here).map(i => i.id))
  const [backups, setBackups] = useState(true)
  const [busy, setBusy] = useState(false)
  const start = async () => { setBusy(true); await run(async () => {
    const n = await api.importAll(card.items.filter(i => !off.includes(i.id)).map(i => i.id), backups)
    close(); say(n > 1 ? fr`Import terminé : ${n} instances et serveurs ajoutés` : fr`Import terminé`)
  }); setBusy(false) }
  return <Dialog title={fr`Importer un Basalt complet`} close={close}><div className="transfer">
    <p>{card.platform === 'darwin' ? fr`Export fait sur un Mac` : card.platform === 'win32' ? fr`Export fait sur Windows` : fr`Export fait sur un autre ordinateur`}, {ago(card.created)}. {fr`Tout s'ajoute à côté de ce que tu as déjà, sans rien effacer.`}</p>
    <Choice {...{ items: card.items, off, setOff, backups, setBackups }} />
    <small>{fr`Un mod est un programme : ouvre seulement un fichier que tu as créé toi-même.`}</small>
    <div className="actions end"><small className="note">{fr`Environ ${fileSize(sizeOf(card.items, off, backups))}`}</small><button className="primary" disabled={busy || card.items.length === off.length} onClick={start}>{busy ? <LoaderCircle className="spin" /> : <Download />}{busy ? fr`Import en cours…` : fr`Importer`}</button></div></div></Dialog>
}

/** Ligne des réglages : tout emporter, ou tout reprendre. */
export function TransferPanel({ run, say }: Pick<Shared, 'run' | 'say'>) {
  const [out, setOut] = useState(false)
  const [card, setCard] = useState<TransferCard | null>(null)
  return <><div className="line"><span>{fr`Changer d'ordinateur`}<small>{fr`Instances, mondes, mods perso et réglages, dans un seul fichier.`}</small></span>
    <div className="actions"><button onClick={() => run(async () => setCard(await api.openTransfer()))}><Download />{fr`Tout importer`}</button><button onClick={() => setOut(true)}><Upload />{fr`Tout exporter`}</button></div></div>
    {out && <ExportDialog {...{ run, say }} close={() => setOut(false)} />}
    {card && <RestoreDialog {...{ run, say, card }} close={() => setCard(null)} />}</>
}
