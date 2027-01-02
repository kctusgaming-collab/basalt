import { Download, FlaskConical, FolderOpen, LoaderCircle, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, RustInfo } from '../shared/types'
import { Dialog, type Shared } from './common'
import { api } from './lib'

/** Seule page officielle : de faux sites au même nom ont servi à voler des comptes. */
const SITE = 'https://playhorizon.dev/download'

/** Lancement expérimental avec Horizon, le Minecraft refait en Rust. */
export function RustDialog({ inst, run, close }: Pick<Shared, 'run'> & { inst: Instance; close: () => void }) {
  const [info, setInfo] = useState<RustInfo | null>(null)
  const [world, setWorld] = useState('')
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState(false)
  const look = useCallback(async () => { setBusy(true); await run(async () => setInfo(await api.rustInfo(inst.id))); setBusy(false) }, [inst.id, run])
  useEffect(() => { void look() }, [look])
  const picked = info?.worlds.find(w => w.folder === world)
  const again = <button disabled={busy} onClick={look}>{busy ? <LoaderCircle className="spin" /> : <RefreshCw />}{fr`Vérifier à nouveau`}</button>
  return <Dialog title={fr`Jouer en Rust`} close={close}><div className="transfer">
    <p>{fr`Horizon est un Minecraft refait en Rust par des passionnés. Il est gratuit, mais ni officiel ni garanti sans bug.`}</p>
    {!info ? busy ? <div className="looking"><LoaderCircle className="spin" />{fr`Recherche d'Horizon…`}</div> : <div className="actions end">{again}</div>
      : !info.found ? <>
        <p><strong>{fr`Horizon n'est pas encore installé.`}</strong> {fr`Prends-le seulement avec ce bouton : de faux sites au même nom volent des comptes.`}</p>
        <div className="actions end"><button className="link" onClick={() => run(async () => { if (await api.chooseRust()) await look() })}>{fr`Il est rangé ailleurs`}</button>{again}<button className="primary" onClick={() => run(() => api.openExternal(SITE))}><Download />{fr`Ouvrir le site officiel`}</button></div></>
      : !info.account ? <>
        <p><strong>{fr`Connecte-toi d'abord dans Horizon.`}</strong> {fr`Il lui faut un compte Microsoft qui possède Minecraft. Basalt ne voit jamais ce compte.`}</p>
        <div className="actions end">{again}<button className="primary" onClick={() => run(() => api.openRust())}><FolderOpen />{fr`Ouvrir Horizon`}</button></div></>
      : <>
        <label>{fr`Monde`}<select value={world} onChange={e => { setWorld(e.target.value); setFresh(false) }}><option value="">{fr`Aucun, aller au menu du jeu`}</option>{info.worlds.map(w => <option key={w.folder} value={w.folder}>{w.name}</option>)}</select></label>
        {picked && <small>{picked.copied && !fresh ? fr`Tu reprends la copie faite pour Horizon. Le monde d'origine n'est pas touché.` : fr`Basalt fait une copie du monde pour Horizon. L'original n'est jamais ouvert.`}</small>}
        {picked?.copied && <label className="line"><span>{fr`Repartir de mon monde actuel`}<small>{fr`Fait une nouvelle copie. L'ancienne reste dans Horizon.`}</small></span><input type="checkbox" className="switch" checked={fresh} onChange={e => setFresh(e.target.checked)} /></label>}
        <ul className="points"><li>{fr`Tes mods et tes shaders Java ne marchent pas ici.`}</li><li>{fr`Le premier lancement télécharge le jeu, ça peut être long.`}</li><li>{fr`Évite les serveurs où tu tiens à ton compte : leur anti-triche peut mal réagir.`}</li></ul>
        <div className="actions end"><small className="note">{fr`Compte : ${info.account}`}</small><button className="primary" onClick={() => { close(); void run(() => api.playRust(inst.id, world || undefined, fresh)) }}><FlaskConical />{fr`Jouer en Rust`}</button></div></>}
  </div></Dialog>
}
