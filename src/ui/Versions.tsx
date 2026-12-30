import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { GameVersion, Instance, Loader, ProjectKind, ProjectVersion } from '../shared/types'
import { Dialog, loaderName, LOADERS, PAPER, type Shared } from './common'
import { ago, api } from './lib'
import { Help } from './Help'

/** Choix d'une version précise d'un projet, parmi celles qui conviennent à l'instance. */
export function VersionDialog({ id, title, kind, inst, close, install }: { id: string; title: string; kind: ProjectKind; inst?: Instance; close: () => void; install: (versionId: string) => void }) {
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null)
  const [error, setError] = useState('')
  const mc = kind === 'modpack' ? undefined : inst?.mcVersion, loader = inst?.loader
  useEffect(() => { api.projectVersions(id, kind, mc, loader).then(setVersions, e => setError((e as Error).message)) }, [id, kind, mc, loader])
  const best = versions?.find(v => v.type === 'release') ?? versions?.[0]
  return <Dialog title={fr`Version de ${title}`} close={close}>
    {mc && <p>{fr`Voici les versions pour Minecraft ${mc}${kind === 'mod' && inst ? fr` avec ${loaderName(inst)}` : ''}.`}</p>}
    {error ? <p className="error" role="alert">{error}</p> : !versions ? <p>{fr`Chargement…`}</p> : !versions.length ? <p>{fr`Aucune version compatible`}</p>
      : <ul className="rows compact versions">{versions.map(v => <li key={v.id}><div className="row-main"><span className="row-text"><strong className="clip">{v.number}{v.type !== 'release' && <em> {v.type === 'beta' ? fr`bêta` : 'alpha'}</em>}</strong>
        <small className="clip">{ago(v.date)}{kind === 'modpack' && ` · Minecraft ${v.gameVersions.slice(-3).join(', ')}`}{v === best && ` · ${fr`conseillée`}`}</small></span></div>
        {kind !== 'modpack' && inst?.content.some(c => c.versionId === v.id) ? <button disabled>{fr`Installée`}</button>
          : <button className={v === best ? 'primary' : undefined} onClick={() => { close(); install(v.id) }}><Download />{fr`Installer`}</button>}</li>)}</ul>}
  </Dialog>
}

/** Change la version de Minecraft ou le loader de l'instance, avec ses mods. */
export function MoveDialog({ inst, close, say }: { inst: Instance; close: () => void; say: Shared['say'] }) {
  const [versions, setVersions] = useState<GameVersion[]>([])
  const [snapshots, setSnapshots] = useState(false)
  const [mc, setMc] = useState(inst.mcVersion)
  const [loader, setLoader] = useState<Loader>(inst.loader)
  const [ready, setReady] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [off, setOff] = useState<string[] | null>(null)
  useEffect(() => { api.gameVersions().then(setVersions, e => setError((e as Error).message)) }, [])
  useEffect(() => {
    setError('')
    if (loader === 'vanilla') { setReady(true); return }
    let alive = true
    setReady(null)
    api.loaderVersions(loader, mc).then(l => { if (alive) setReady(l.length > 0) }, e => { if (alive) setError((e as Error).message) })
    return () => { alive = false }
  }, [mc, loader])
  const at = (v: string) => versions.findIndex(x => x.id === v), older = at(mc) > at(inst.mcVersion), same = mc === inst.mcVersion && loader === inst.loader
  const start = async () => {
    setBusy(true); setError('')
    try {
      const list = await api.changeVersion(inst.id, mc, loader)
      if (list.length) setOff(list)
      else { close(); say(fr`${inst.name} est passée en ${mc}`) }
    } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  if (off) return <Dialog title={fr`${inst.name} est passée en ${mc}`} close={close}>
    <p>{fr`Ces mods n'existent pas pour cette version. Ceux que tu avais sont désactivés :`}</p>
    <ul className="off-list">{off.map(t => <li key={t}>{t}</li>)}</ul>
    <div className="actions end"><button className="primary" onClick={close}>{fr`Fermer`}</button></div></Dialog>
  return <Dialog title={fr`Changer de version`} close={close} steady><form onSubmit={e => { e.preventDefault(); void start() }}>
    <label>{fr`Version de Minecraft`}<select value={mc} disabled={busy} onChange={e => setMc(e.target.value)}>{versions.length ? versions.filter(v => v.type === 'release' || v.id === inst.mcVersion || (snapshots && v.type === 'snapshot')).map(v => <option key={v.id}>{v.id}</option>) : <option>{mc}</option>}</select></label>
    <label className="check"><input type="checkbox" checked={snapshots} onChange={e => setSnapshots(e.target.checked)} />{fr`Afficher les snapshots`}</label>
    <fieldset disabled={busy}><legend><span className="helped">{fr`Mods`}<Help word="loader" /></span></legend><div className="segments">{(inst.loader === 'paper' ? [PAPER] : inst.host && inst.loader === 'vanilla' ? [...LOADERS, PAPER] : LOADERS).map(([l, label]) => <label key={l}><input type="radio" name="move-loader" checked={loader === l} onChange={() => setLoader(l)} />{label}</label>)}</div></fieldset>
    <small>{fr`Basalt prend la bonne version de chaque mod et sauvegarde tes mondes. Tu pourras annuler depuis l'onglet Contenu.`}{inst.pack && ` ${fr`L'instance ne suivra plus son modpack.`}`}</small>
    {older && <p className="warn">{fr`C'est une version plus ancienne : les mondes déjà ouverts en ${inst.mcVersion} risquent de ne plus marcher.`}</p>}
    {(error || ready === false) && <p className="error" role="alert">{error || fr`${loaderName({ loader })} n'est pas disponible pour Minecraft ${mc}`}</p>}
    <div className="actions end"><button className="primary" disabled={busy || same || !ready}>{busy ? fr`Changement en cours…` : fr`Changer de version`}</button></div>
  </form></Dialog>
}
