import { Check, FolderOpen, FolderSync, RefreshCw, Send, Users } from 'lucide-react'
import { useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance } from '../shared/types'
import type { Shared } from './common'
import { ago, api } from './lib'

const some = (l: string[]) => l.length > 6 ? fr`${l.slice(0, 5).join(', ')} et ${l.length - 5} autres` : l.join(', ')

/** État du partage continu, sur la page de l'instance. */
export function LiveBar({ inst, live, run, say, invite }: Pick<Shared, 'run' | 'say' | 'invite'> & { inst: Instance; live: boolean }) {
  const [busy, setBusy] = useState(false)
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); await run(fn); setBusy(false) }
  const { share, follow } = inst, next = follow?.next
  if (share) return <div className="pack" data-warn={!!share.problem || undefined}><FolderSync /><span><strong>{fr`Partagée en continu`}</strong><small>{share.problem ? fr`Le dernier envoi a échoué : ${share.problem}` : share.at ? fr`Dernier envoi ${ago(share.at)}. Tes changements partent tout seuls quand Basalt est ouvert.` : fr`Envoi en cours…`}</small></span>
    <button onClick={() => invite(inst)}>{fr`Gérer le partage`}</button></div>
  if (!follow) return null
  const update = () => act(async () => { await api.follow(inst.id, 'apply'); say(fr`${inst.name} est à jour`) })
  return <div className="pack" data-new={!!next || undefined}><Users /><span><strong>{next ? fr`Ton ami a changé cette instance` : fr`Suit l'instance d'un ami`}</strong>
    {next ? <>{next.mcVersion !== inst.mcVersion && <small>{fr`Elle passe à Minecraft ${next.mcVersion}.`}</small>}
      {next.added.length > 0 && <small>{fr`Ajoutés : ${some(next.added)}`}</small>}{next.removed.length > 0 && <small>{fr`Retirés : ${some(next.removed)}`}</small>}{next.changed.length > 0 && <small>{fr`Mis à jour : ${some(next.changed)}`}</small>}
      <small>{fr`Un mod est un programme : accepte seulement ceux des personnes en qui tu as confiance.`}</small></>
      : <small>{fr`Basalt te proposera ses prochains changements. Ce que tu ajoutes toi-même reste.`}</small>}</span>
    {next ? <button className="primary" disabled={busy || live} title={live ? fr`Ferme d'abord le jeu` : undefined} onClick={update}><RefreshCw className={busy ? 'spin' : undefined} />{busy ? fr`Mise à jour…` : fr`Mettre à jour`}</button>
      : <button disabled={busy} onClick={() => act(async () => { if (!await api.follow(inst.id, 'check')) say(fr`Rien de nouveau`) })}><RefreshCw className={busy ? 'spin' : undefined} />{fr`Vérifier`}</button>}
    <button className="link" disabled={busy} onClick={() => act(async () => { await api.follow(inst.id, 'stop'); say(fr`Cette instance ne suit plus celle de ton ami`) })}>{fr`Ne plus suivre`}</button></div>
}

/** Onglet « Garder à jour » de la fenêtre d'invitation. */
export function LiveForm({ inst, serverId }: { inst: Instance; serverId?: string }) {
  const { share } = inst
  const [link, setLink] = useState(share?.link ?? '')
  const [busy, setBusy] = useState('')
  const [text, setText] = useState<{ bad: boolean; say: string } | null>(null)
  const act = async (name: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(name); setText(null)
    try { const r = await fn(); if (done && r !== false) setText({ bad: false, say: done }) } catch (e) { setText({ bad: true, say: (e as Error).message }) }
    setBusy('')
  }
  const note = text && <p role={text.bad ? 'alert' : 'status'} className={text.bad ? 'error' : 'good'}>{text.say}</p>
  if (!share) return <div className="sharing">
    <p>{fr`Quand tu ajoutes ou retires un mod, tes amis reçoivent le changement et l'acceptent en un clic.`}</p>
    <p>{fr`Basalt n'a pas de serveur : le fichier passe par ton Google Drive, ton Dropbox ou un autre dossier synchronisé.`}</p>
    <small>{fr`Tes mondes, tes touches et ton compte n'y sont pas.`}</small>{note}
    <div className="actions end"><button className="primary" disabled={!!busy} onClick={() => act('start', () => api.share(inst.id, 'start', serverId))}><FolderSync />{busy ? fr`Création…` : fr`Choisir le dossier`}</button></div></div>
  return <div className="sharing"><ol>
      <li><strong>{fr`Le fichier est créé`}</strong><small className="path">{share.file}</small><button onClick={() => act('show', () => api.share(inst.id, 'show'))}><FolderOpen />{fr`Voir le fichier`}</button></li>
      <li><strong>{fr`Colle son lien de partage`}</strong><small>{fr`Sur Drive ou Dropbox, partage ce fichier avec « tous ceux qui ont le lien », puis copie le lien ici. Tout le monde ayant le lien pourra voir ta liste de mods.`}</small>
        <form onSubmit={e => { e.preventDefault(); void act('link', () => api.shareLink(inst.id, link), link.trim() ? fr`Le lien marche. Tes amis recevront tes changements.` : fr`Lien retiré`) }}><input type="url" aria-label={fr`Lien de partage`} spellCheck={false} placeholder="https://" value={link} onChange={e => setLink(e.target.value)} />
          <button disabled={!!busy || link.trim() === (share.link ?? '')}><Check />{busy === 'link' ? fr`Vérification…` : fr`Vérifier`}</button></form></li>
      <li><strong>{fr`Envoie le fichier à tes amis`}</strong><small>{share.link ? fr`Une seule fois : ils l'ouvrent dans Basalt, et la suite arrive toute seule.` : fr`Sans lien, ils doivent l'ouvrir depuis le même dossier synchronisé que toi.`}</small></li></ol>
    {note}
    <div className="actions end"><button className="danger" disabled={!!busy} onClick={() => act('stop', () => api.share(inst.id, 'stop'))}>{fr`Arrêter le partage`}</button><button disabled={!!busy} onClick={() => act('send', () => api.share(inst.id, 'send'), fr`Envoyé`)}><Send />{fr`Envoyer maintenant`}</button></div></div>
}
