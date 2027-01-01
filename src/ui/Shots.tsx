import { Copy, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance } from '../shared/types'
import { Empty, type Shared } from './common'
import { ago, api } from './lib'
import { Viewer, type Shot } from './Viewer'

/** Captures d'une ou plusieurs instances, les plus récentes d'abord. */
function Gallery({ shots, reload, run, say, go, instances }: Pick<Shared, 'run' | 'say'> & { instances: Instance[]; shots: Shot[]; reload: () => Promise<unknown>; go?: Shared['go'] }) {
  const [open, setOpen] = useState('')
  return <><ul className="gallery">{shots.map(s => <li key={s.url}>
    <button className="shot" aria-label={fr`Ouvrir ${s.file}`} onClick={() => setOpen(s.url)}><img src={s.thumb} alt="" loading="lazy" decoding="async" /></button>
    <div><small className="clip">{go && <><button className="link" onClick={() => go({ page: 'instance', id: s.inst.id, tab: 'shots' })}>{s.inst.name}</button>·</>}<span>{ago(s.taken)}</span></small>
      <button className="icon" aria-label={fr`Copier l'image`} title={fr`Copier l'image`} onClick={() => run(async () => { await api.screenshot(s.inst.id, s.file, 'copy'); say(fr`Image copiée`) })}><Copy /></button>
      <button className="icon" aria-label={fr`Mettre à la corbeille`} title={fr`Mettre à la corbeille`} onClick={() => run(async () => { await api.screenshot(s.inst.id, s.file, 'trash'); await reload() })}><Trash2 /></button></div></li>)}</ul>
    {open && <Viewer {...{ shots, instances, reload }} at={open} close={() => setOpen('')} />}</>
}

const load = async (list: Instance[]): Promise<Shot[]> =>
  (await Promise.all(list.map(async inst => (await api.screenshots(inst.id)).map(s => ({ ...s, inst }))))).flat().sort((a, b) => b.taken - a.taken)
const NoShots = () => <Empty title={fr`Aucune capture`}><p>{fr`Appuie sur F2 en jeu (Fn + F2 sur certains Mac). Tes images arriveront ici.`}</p></Empty>

/** Captures d'une seule instance. */
export function Shots({ inst, live, run, say, state }: Pick<Shared, 'run' | 'say' | 'state'> & { inst: Instance; live: boolean }) {
  const [shots, setShots] = useState<Shot[] | null>(null)
  const reload = useCallback(() => run(async () => setShots(await load([inst]))), [inst.id, run])
  useEffect(() => { void reload() }, [reload, live])
  return !shots ? null : shots.length ? <Gallery {...{ shots, reload, run, say }} instances={state.instances} /> : <NoShots />
}

/** Captures de toutes les instances. */
export function ShotsPage({ state, run, say, go }: Shared) {
  const [shots, setShots] = useState<Shot[] | null>(null)
  const [only, setOnly] = useState('')
  // La liste se relit quand une instance apparaît, change de nom, démarre ou s'arrête, et quand on revient dans Basalt.
  const key = JSON.stringify([state.instances.map(i => [i.id, i.name]), state.running])
  const reload = useCallback(() => run(async () => setShots(await load(state.instances))), [key, run])
  useEffect(() => { void reload(); addEventListener('focus', reload); return () => removeEventListener('focus', reload) }, [reload])
  const owners = state.instances.filter(i => shots?.some(s => s.inst.id === i.id))
  const shown = shots?.filter(s => !owners.some(i => i.id === only) || s.inst.id === only)
  return <><div className="head"><h1>{fr`Captures`}</h1>{owners.length > 1 && <select aria-label={fr`Instance`} value={only} onChange={e => setOnly(e.target.value)}><option value="">{fr`Toutes les instances`}</option>{owners.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select>}</div>
    {!shown ? null : shown.length ? <Gallery {...{ shots: shown, reload, run, say, go }} instances={state.instances} /> : <NoShots />}</>
}
