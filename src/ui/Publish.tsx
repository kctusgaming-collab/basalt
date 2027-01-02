import { ArrowLeft, ExternalLink, FilePlus, LoaderCircle, Plus, Upload } from 'lucide-react'
import { useCallback, useRef, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import { accepts } from '../shared/ranges'
import type { ModrinthPage, ModSide, OwnProject, PublishInfo, PublishOrder } from '../shared/types'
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
    <small>{fr`Sur Modrinth, crée un PAT et coche seulement : lire les données de l'utilisateur, créer des projets (la première ligne de ce nom), lire des projets, créer des versions et lire des versions.`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal(KEYS))}>{fr`créer ma clé`}</button></small></label></form>
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const CHANNELS = [['release', fr`Finale`], ['beta', fr`Bêta`], ['alpha', fr`Alpha`]] as const

const CATEGORIES = [['adventure', fr`Aventure`], ['equipment', fr`Équipement`], ['utility', fr`Utile`], ['optimization', fr`Optimisation`], ['social', fr`Entre joueurs`], ['game-mechanics', fr`Règles du jeu`], ['decoration', fr`Décoration`], ['mobs', fr`Créatures`], ['worldgen', fr`Génération du monde`], ['technology', fr`Technologie`], ['magic', fr`Magie`], ['food', fr`Nourriture`], ['storage', fr`Rangement`], ['transportation', fr`Transport`], ['minigame', fr`Mini-jeu`], ['economy', fr`Économie`], ['management', fr`Gestion`], ['library', fr`Bibliothèque de code`], ['cursed', fr`Absurde`]] as const
const LICENSES = [['LicenseRef-All-Rights-Reserved', fr`Tous droits réservés`], ['MIT', 'MIT'], ['Apache-2.0', 'Apache 2.0'], ['GPL-3.0-only', 'GPL 3'], ['LGPL-3.0-only', 'LGPL 3'], ['MPL-2.0', 'MPL 2'], ['CC0-1.0', 'CC0']] as const
const SIDES = [['client', fr`Chez le joueur`], ['server', fr`Sur le serveur`], ['both', fr`Les deux`]] as const
const slugOf = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64)

/** Crée la page du mod sur Modrinth. Elle commence en brouillon. */
function NewPage({ p, back, done, rekey }: { p: OwnProject; rekey: () => void; back?: () => void; done: (page: ModrinthPage) => void }) {
  const [title, setTitle] = useState(p.name)
  const [slug, setSlug] = useState<string | null>(null)
  const [summary, setSummary] = useState(p.description.replace(/\s+/g, ' ').slice(0, 255))
  const [body, setBody] = useState('')
  const [categories, setCategories] = useState<string[]>([])
  const [license, setLicense] = useState<string>(LICENSES[0][0])
  const [side, setSide] = useState<ModSide>('both')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void api.pageHints(p.id).then(h => {
    setSide(h.side)
    const same = LICENSES.find(([k]) => plain(k).replace('only', '') === plain(h.license).replace(/only|orlater/, ''))
    if (same) setLicense(same[0])
  }).catch(() => {}) }, [p.id])
  const address = slug ?? slugOf(title)
  return <form className="transfer" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError('')
    try { done(await api.createPage(p.id, { title, slug: address, summary, body, categories, license, side })) } catch (x) { setError((x as Error).message); setBusy(false) }
  }}>
    <label>{fr`Nom`}<input required minLength={3} maxLength={64} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label>{fr`Adresse de la page`}<div className="pair"><small>modrinth.com/mod/</small><input required minLength={3} maxLength={64} pattern="[A-Za-z0-9._\-]+" title={fr`Des lettres sans accent, des chiffres et des tirets`} value={address} spellCheck={false} onChange={e => setSlug(e.target.value)} /></div></label>
    <label>{fr`En une phrase`}<input required maxLength={255} value={summary} onChange={e => setSummary(e.target.value)} /></label>
    <label>{fr`Présentation complète`}<textarea rows={4} maxLength={65000} value={body} placeholder={fr`Ce que fait ton mod et comment s'en servir`} onChange={e => setBody(e.target.value)} /></label>
    <small>{fr`Modrinth demande une présentation en anglais, seule ou avec une autre langue.`}</small>
    <fieldset><legend>{fr`Catégories, 3 au maximum`}</legend><div className="mcs all">{CATEGORIES.map(([k, l]) => <label key={k}><input type="checkbox" checked={categories.includes(k)} disabled={categories.length > 2 && !categories.includes(k)} onChange={e => setCategories(e.target.checked ? [...categories, k] : categories.filter(x => x !== k))} />{l}</label>)}</div></fieldset>
    <fieldset><legend>{fr`Où faut-il l'installer ?`}</legend><div className="segments three">{SIDES.map(([k, l]) => <label key={k}><input type="radio" name="side" checked={side === k} onChange={() => setSide(k)} />{l}</label>)}</div></fieldset>
    <label>{fr`Licence`}<select value={license} onChange={e => setLicense(e.target.value)}>{LICENSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    {error && <><p role="alert" className="error">{error}</p>{/clé|key/.test(error) && <button type="button" className="link" onClick={rekey}>{fr`Changer de clé`}</button>}</>}
    <div className="actions end">{back && <button type="button" className="link" disabled={busy} onClick={back}><ArrowLeft />{fr`Retour`}</button>}<small className="note">{fr`Un brouillon que toi seul peux voir.`}</small><button className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" /> : <FilePlus />}{busy ? fr`Création…` : fr`Créer la page`}</button></div>
  </form>
}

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
  const [making, setMaking] = useState(false)
  const v = p.versions.find(x => x.id === versionId) ?? p.versions[0]
  // La page liée change en cours de route (création, envoi) : la liste ne doit pas être relue pour autant.
  const linked = useRef(p.modrinth?.id)
  const look = useCallback(async () => {
    setError(''); setInfo(null)
    try {
      const i = await api.publishInfo(), names = [p.name, p.modId ?? ''].map(plain).filter(Boolean)
      setInfo(i); setPage(now => now || (i.pages.find(x => x.id === linked.current) ?? i.pages.find(x => names.includes(plain(x.slug)) || names.includes(plain(x.title))))?.id || '')
    } catch (e) { setError((e as Error).message) }
  }, [p.modId, p.name])
  useEffect(() => { if (state.modrinth) void look() }, [state.modrinth, look])
  useEffect(() => { setChannel(/alpha/i.test(v.number) ? 'alpha' : /beta|bêta|-(pre|rc)/i.test(`${v.number} ${v.file} ${p.name}`) ? 'beta' : 'release') }, [v.number])
  // Un mod qui ne dit pas ses versions de Minecraft les accepterait toutes : au joueur de choisir.
  useEffect(() => { if (info) setMinecraft(v.minecraft.some(r => r.trim() !== '*') ? info.releases.filter(r => accepts(v.minecraft, r)) : []) }, [info, v.id, v.minecraft])
  const chosen = info?.pages.find(x => x.id === page)
  const shown = info?.releases.filter((r, n) => n < 24 || minecraft.includes(r)) ?? []
  const draft = chosen?.status === 'draft'
  if (url) return <Dialog title={fr`Publier ${p.name}`} close={close}><div className="transfer"><p><strong>{chosen?.status === 'approved' ? fr`${p.name} ${v.number} est en ligne.` : fr`${p.name} ${v.number} est sur sa page.`}</strong>{chosen?.status !== 'approved' && <> {draft ? fr`Il reste une étape : relis ta page, ajoute une image, puis clique sur « Submit for review ». Les joueurs la verront quand Modrinth l'aura acceptée.` : fr`Les joueurs la verront quand Modrinth aura accepté la page.`}</>}</p>
    <div className="actions end"><button onClick={close}>{fr`Fermer`}</button><button className="primary" onClick={() => run(() => api.openExternal(draft ? `https://modrinth.com/mod/${chosen!.slug}` : url))}><ExternalLink />{draft ? fr`Finir ma page` : fr`Voir sur Modrinth`}</button></div></div></Dialog>
  return <Dialog title={making || info?.pages.length === 0 ? fr`Créer la page de ${p.name}` : fr`Publier ${p.name}`} close={close}>
    {!state.modrinth ? <div className="transfer"><p>{fr`Basalt envoie ton mod sur sa page Modrinth. Il lui faut une clé, gratuite, que tu crées dans ton compte Modrinth.`}</p><ModrinthKey {...kit} /></div>
      : !info ? <div className="transfer">{error ? <><p role="alert" className="error">{error}</p><div className="actions end"><button onClick={() => run(async () => { await api.setModrinthKey('') })}>{fr`Changer de clé`}</button><button className="primary" onClick={look}>{fr`Réessayer`}</button></div></> : <div className="looking"><LoaderCircle className="spin" />{fr`Lecture de tes pages Modrinth…`}</div>}</div>
      : making || !info.pages.length ? <NewPage p={p} back={info.pages.length ? () => setMaking(false) : undefined} rekey={() => run(async () => { await api.setModrinthKey('') })} done={x => { setInfo({ ...info, pages: [x, ...info.pages] }); setPage(x.id); setMaking(false) }} />
      : <form className="transfer" onSubmit={async e => {
        e.preventDefault(); setBusy(true); setError('')
        try { setUrl(await api.publishVersion(p.id, { versionId: v.id, page, changelog: changelog.trim(), channel, minecraft })) } catch (x) { setError((x as Error).message) }
        setBusy(false)
      }}>
        <label>{fr`Version à publier`}<select value={v.id} onChange={e => setVersionId(e.target.value)}>{p.versions.map(x => <option key={x.id} value={x.id}>{x.number} · {x.loaders.map(l => loaderName({ loader: l })).join(', ')}{x.published ? ` · ${fr`sur Modrinth`}` : ''}</option>)}</select></label>
        <label>{fr`Page Modrinth`}<select required value={page} onChange={e => setPage(e.target.value)}><option value="" disabled>{fr`Choisis la page de ton mod`}</option>{info.pages.map(x => <option key={x.id} value={x.id}>{x.title}{x.status === 'draft' ? ` · ${fr`brouillon`}` : ''}</option>)}</select></label>
        <button type="button" className="link" onClick={() => setMaking(true)}><Plus />{fr`Créer une nouvelle page`}</button>
        <label>{fr`Ce qui change`}<textarea rows={3} maxLength={60000} value={changelog} placeholder={fr`Par exemple : nouveau menu, bug corrigé…`} onChange={e => setChangelog(e.target.value)} /></label>
        <fieldset><legend>{fr`Sorte de version`}</legend><div className="segments three">{CHANNELS.map(([k, l]) => <label key={k}><input type="radio" name="channel" checked={channel === k} onChange={() => setChannel(k)} />{l}</label>)}</div></fieldset>
        <fieldset><legend>{fr`Versions de Minecraft où ton mod marche`}</legend><div className="mcs">{shown.map(r => <label key={r}><input type="checkbox" checked={minecraft.includes(r)} onChange={e => setMinecraft(e.target.checked ? info.releases.filter(x => x === r || minecraft.includes(x)) : minecraft.filter(x => x !== r))} />{r}</label>)}</div></fieldset>
        {v.needs.length > 0 && <small>{fr`Marqué comme nécessaire : ${v.needs.join(', ')}`}</small>}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="actions end"><small className="note">{!chosen || chosen.status === 'approved' ? fr`Tout le monde pourra la télécharger.` : fr`Cette page n'est pas encore publique.`}</small><button className="primary" disabled={busy || !page || !minecraft.length}>{busy ? <LoaderCircle className="spin" /> : <Upload />}{busy ? fr`Envoi…` : fr`Publier`}</button></div>
      </form>}
  </Dialog>
}
