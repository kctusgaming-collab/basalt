import { Copy, ExternalLink, LoaderCircle, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Storage } from '../shared/types'
import { Dialog, type Shared } from './common'
import { api, fileSize } from './lib'

const ISSUES = 'https://github.com/kctusgaming-collab/basalt/issues/new'

/** Prépare un rapport que le joueur relit avant de l'envoyer lui-même. */
export function ReportDialog({ id, run, say, close }: Shared & { id?: string; close: () => void }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { void run(async () => setText(await api.report(id))) }, [id, run])
  const copy = () => navigator.clipboard.writeText(text ?? '')
  return <Dialog title={fr`Signaler un problème`} close={close}>
    <p>{fr`Ce rapport aide à comprendre la panne. Ton pseudo, le nom de ton ordinateur et tes clés en sont retirés, mais relis-le : sur GitHub, tout le monde pourra le voir.`}</p>
    {text === null ? <div className="looking"><LoaderCircle className="spin" />{fr`Préparation…`}</div>
      : <textarea className="report" aria-label={fr`Rapport`} spellCheck={false} value={text} onChange={e => setText(e.target.value)} />}
    <div className="actions end"><button disabled={!text} onClick={() => run(async () => { await copy(); say(fr`Rapport copié`) })}><Copy />{fr`Copier`}</button>
      <button className="primary" disabled={!text} onClick={() => run(async () => { await copy(); await api.openExternal(ISSUES); say(fr`Rapport copié : colle-le dans la page qui vient de s'ouvrir`) })}><ExternalLink />{fr`Copier et ouvrir GitHub`}</button></div>
  </Dialog>
}

/** Place prise par chaque instance, et fichiers du jeu devenus inutiles. */
export function StoragePanel({ run, say, go }: Shared) {
  const [data, setData] = useState<Storage | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => setData(await api.storage()), [])
  useEffect(() => { void run(load) }, [load, run])
  const clean = async () => { setBusy(true); await run(async () => { const n = await api.clean(); await load(); say(fr`${fileSize(n)} libérés`) }); setBusy(false) }
  return <fieldset className="storage"><legend>{fr`Espace disque`}</legend>
    {!data ? <div className="looking"><LoaderCircle className="spin" />{fr`Calcul en cours…`}</div> : <>
      <ul className="rows compact">{data.instances.map(i => <li key={i.id}><button className="row-main" onClick={() => go({ page: 'instance', id: i.id })}><strong className="clip">{i.name}</strong></button><span>{fileSize(i.size)}</span></li>)}
        <li><div className="row-main"><span className="row-text"><strong>{fr`Fichiers du jeu`}</strong><small>{fr`Minecraft, Java et les loaders, partagés entre les instances.`}</small></span></div><span>{fileSize(data.shared)}</span></li></ul>
      {data.unused > 1048576
        ? <div className="line"><span>{fileSize(data.unused)}{' '}{fr`ne servent plus`}<small>{fr`Restes de versions qu'aucune instance n'utilise. Tes mondes et tes mods ne sont pas touchés.`}</small></span><button disabled={busy} onClick={clean}><Trash2 />{busy ? fr`Nettoyage…` : fr`Nettoyer`}</button></div>
        : <small>{fr`Rien à nettoyer.`}</small>}</>}
  </fieldset>
}
