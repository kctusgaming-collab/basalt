import { ExternalLink, LoaderCircle, Upload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import { accepts } from '../shared/ranges'
import type { OwnProject, PublishInfo, PublishOrder } from '../shared/types'
import { Dialog, loaderName, type Shared } from './common'
import { api } from './lib'

type Kit = Pick<Shared, 'state' | 'run' | 'say'>
const KEYS = 'https://modrinth.com/settings/pats'

/** Clé Modrinth, pour publier ses mods depuis Basalt. */
export function ModrinthKey({ state, run, say }: Kit) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (k: string) => { setBusy(true); if (await run(() => api.setModrinthKey(k))) { setKey(''); say(k ? fr`Clé Modrinth ajoutée` : fr`Clé oubliée`) } setBusy(false) }
  if (state.modrinth) return <div className="line"><span>{fr`Publication sur Modrinth activée`}<small>{fr`Ta clé reste chiffrée sur cet ordinateur.`}</small></span><button disabled={busy} onClick={() => save('')}>{fr`Retirer la clé`}</button></div>
  return <form onSubmit={e => { e.preventDefault(); void save(key) }}><label>{fr`Clé Modrinth, pour publier tes mods`}<div className="pair"><input type="password" value={key} autoComplete="off" spellCheck={false} placeholder="mrp_…" onChange={e => setKey(e.target.value)} /><button disabled={busy || !key.trim()}>{busy ? fr`Vérification…` : fr`Ajouter`}</button></div>
    <small>{fr`Sur Modrinth, crée un PAT et coche seulement : lire les données de l'utilisateur, lire des projets, lire des versions et créer des versions.`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal(KEYS))}>{fr`créer ma clé`}</button></small></label></form>
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const CHANNELS = [['release', fr`Finale`], ['beta', fr`Bêta`], ['alpha', fr`Alpha`]] as const

/** Envoie une version d'un mod perso sur sa page Modrinth. */
export function PublishDialog({ p, close, ...kit }: Kit & { p: OwnProject; close: () => void }) {
  const { state, run } = kit
  const [info, setInfo] = useState<PublishInfo | null>(null)
  const [error, setError] = useState('')
  const [versionId, setVersionId] = useState((p.versions.find(v => !v.published) ?? p.versions[0]).id)
  const [page, setPage] = useState('')
  const [changelog, setChangelog] = useState('')
  const [channel, setChannel] = useState<PublishOrder['channel']>('release')
  const [minecraft, setMinecraft] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState('')
  const v = p.versions.find(x => x.id === versionId) ?? p.versions[0]
  const look = useCallback(async () => {
    setError(''); setInfo(null)
    try {
      const i = await api.publishInfo(), names = [p.name, p.modId ?? ''].map(plain).filter(Boolean)
      setInfo(i); setPage(now => now || (i.pages.find(x => x.id === p.modrinth?.id) ?? i.pages.find(x => names.includes(plain(x.slug)) || names.includes(plain(x.title))))?.id || '')
    } catch (e) { setError((e as Error).message) }
  }, [p.id, p.modId, p.name, p.modrinth?.id])
  useEffect(() => { if (state.modrinth) void look() }, [state.modrinth, look])
  useEffect(() => { setChannel(/alpha/i.test(v.number) ? 'alpha' : /beta|bêta|-(pre|rc)/i.test(`${v.number} ${v.file} ${p.name}`) ? 'beta' : 'release') }, [v.number])
  // Un mod qui ne dit pas ses versions de Minecraft les accepterait toutes : au joueur de choisir.
  useEffect(() => { if (info) setMinecraft(v.minecraft.some(r => r.trim() !== '*') ? info.releases.filter(r => accepts(v.minecraft, r)) : []) }, [info, v.id, v.minecraft])
  const chosen = info?.pages.find(x => x.id === page)
  const shown = info?.releases.filter((r, n) => n < 24 || minecraft.includes(r)) ?? []
  if (url) return <Dialog title={fr`Publier ${p.name}`} close={close}><div className="transfer"><p><strong>{chosen?.status === 'approved' ? fr`${p.name} ${v.number} est en ligne.` : fr`${p.name} ${v.number} est sur sa page.`}</strong>{chosen?.status !== 'approved' && <> {fr`Les joueurs la verront quand Modrinth aura accepté la page.`}</>}</p>
    <div className="actions end"><button onClick={close}>{fr`Fermer`}</button><button className="primary" onClick={() => run(() => api.openExternal(url))}><ExternalLink />{fr`Voir sur Modrinth`}</button></div></div></Dialog>
  return <Dialog title={fr`Publier ${p.name}`} close={close}>
    {!state.modrinth ? <div className="transfer"><p>{fr`Basalt envoie ton mod sur sa page Modrinth. Il lui faut une clé, gratuite, que tu crées dans ton compte Modrinth.`}</p><ModrinthKey {...kit} /></div>
      : !info ? <div className="transfer">{error ? <><p role="alert" className="error">{error}</p><div className="actions end"><button onClick={() => run(async () => { await api.setModrinthKey('') })}>{fr`Changer de clé`}</button><button className="primary" onClick={look}>{fr`Réessayer`}</button></div></> : <div className="looking"><LoaderCircle className="spin" />{fr`Lecture de tes pages Modrinth…`}</div>}</div>
      : !info.pages.length ? <div className="transfer"><p>{fr`Le compte ${info.name} n'a pas encore de page de mod. Crée-la d'abord sur Modrinth, avec sa description et son image, puis reviens ici.`}</p><div className="actions end"><button onClick={look}>{fr`C'est fait`}</button><button className="primary" onClick={() => run(() => api.openExternal('https://modrinth.com/dashboard/projects'))}><ExternalLink />{fr`Créer ma page`}</button></div></div>
      : <form className="transfer" onSubmit={async e => {
        e.preventDefault(); setBusy(true); setError('')
        try { setUrl(await api.publishVersion(p.id, { versionId: v.id, page, changelog: changelog.trim(), channel, minecraft })) } catch (x) { setError((x as Error).message) }
        setBusy(false)
      }}>
        <label>{fr`Version à publier`}<select value={v.id} onChange={e => setVersionId(e.target.value)}>{p.versions.map(x => <option key={x.id} value={x.id}>{x.number} · {x.loaders.map(l => loaderName({ loader: l })).join(', ')}{x.published ? ` · ${fr`sur Modrinth`}` : ''}</option>)}</select></label>
        <label>{fr`Page Modrinth`}<select required value={page} onChange={e => setPage(e.target.value)}><option value="" disabled>{fr`Choisis la page de ton mod`}</option>{info.pages.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
        <label>{fr`Ce qui change`}<textarea rows={3} maxLength={60000} value={changelog} placeholder={fr`Par exemple : nouveau menu, bug corrigé…`} onChange={e => setChangelog(e.target.value)} /></label>
        <fieldset><legend>{fr`Sorte de version`}</legend><div className="segments three">{CHANNELS.map(([k, l]) => <label key={k}><input type="radio" name="channel" checked={channel === k} onChange={() => setChannel(k)} />{l}</label>)}</div></fieldset>
        <fieldset><legend>{fr`Versions de Minecraft où ton mod marche`}</legend><div className="mcs">{shown.map(r => <label key={r}><input type="checkbox" checked={minecraft.includes(r)} onChange={e => setMinecraft(e.target.checked ? info.releases.filter(x => x === r || minecraft.includes(x)) : minecraft.filter(x => x !== r))} />{r}</label>)}</div></fieldset>
        {v.needs.length > 0 && <small>{fr`Marqué comme nécessaire : ${v.needs.join(', ')}`}</small>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions end"><small className="note">{!chosen || chosen.status === 'approved' ? fr`Tout le monde pourra la télécharger.` : fr`Cette page n'est pas encore publique.`}</small><button className="primary" disabled={busy || !page || !minecraft.length}>{busy ? <LoaderCircle className="spin" /> : <Upload />}{busy ? fr`Envoi…` : fr`Publier`}</button></div>
      </form>}
  </Dialog>
}
