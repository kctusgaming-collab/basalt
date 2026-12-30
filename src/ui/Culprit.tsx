import { Check, CircleCheck, LoaderCircle, Play, SearchCheck, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance } from '../shared/types'
import { Dialog, type Shared } from './common'
import { api } from './lib'

const mods = (inst: Instance) => inst.content.filter(c => c.kind === 'mod' && c.enabled).length

/** Ouvre la recherche du mod qui pose problème. Absent s'il n'y a rien à chercher. */
export function FindCulprit({ inst, state, run, live, icon }: { inst: Instance; live: boolean; icon?: boolean } & Pick<Shared, 'state' | 'run'>) {
  const [open, setOpen] = useState(false)
  const [auto, setAuto] = useState(true)
  if (mods(inst) < 2 || (state.searches[inst.id] && state.searches[inst.id].status !== 'done')) return null
  const label = fr`Trouver le mod en cause`, tries = Math.ceil(Math.log2(mods(inst))) + 3
  return <><button type="button" className={icon ? 'icon framed' : undefined} disabled={live} title={icon ? label : undefined} aria-label={icon ? label : undefined} onClick={() => setOpen(true)}><SearchCheck />{!icon && label}</button>
    {open && <Dialog title={label} close={() => setOpen(false)}><form onSubmit={e => { e.preventDefault(); void run(() => api.startSearch(inst.id, auto)).then(ok => { if (ok) setOpen(false) }) }}>
      <p>{fr`Basalt désactive une partie des mods, regarde si le problème est encore là, et recommence jusqu'à trouver le coupable. À la fin, tous tes mods sont remis.`}</p>
      {inst.host ? <p className="note">{fr`Le serveur va s'ouvrir et se fermer tout seul environ ${tries} fois, dans un monde d'essai. Ton monde n'est pas touché.`}</p>
        : <fieldset className="choices"><legend>{fr`Quand arrive le problème ?`}</legend>
          <label><input type="radio" name="when" checked={auto} onChange={() => setAuto(true)} /><span>{fr`Minecraft plante en s'ouvrant`}<small>{fr`Basalt fait tout seul : Minecraft va s'ouvrir et se fermer environ ${tries} fois.`}</small></span></label>
          <label><input type="radio" name="when" checked={!auto} onChange={() => setAuto(false)} /><span>{fr`Plus tard, en jouant`}<small>{fr`À chaque essai, tu lances le jeu et tu dis si le problème est encore là. Joue dans un monde créé pour ça : les blocs des mods désactivés disparaissent des mondes que tu ouvres.`}</small></span></label></fieldset>}
      <div className="actions end"><button className="primary"><SearchCheck />{fr`Commencer`}</button></div></form></Dialog>}</>
}

/** Recherche en cours, puis son résultat. */
export function SearchCard({ inst, state, run, play, live, say }: { inst: Instance; live: boolean } & Pick<Shared, 'state' | 'run' | 'play' | 'say'>) {
  const s = state.searches[inst.id]
  if (!s) return null
  const close = () => run(() => api.stopSearch(inst.id)), r = s.result
  if (r) {
    const [title, text] = r.kind === 'mods' ? [r.mods.length > 1 ? fr`Ces mods ne vont pas ensemble` : fr`« ${r.mods[0].title} » cause le problème`, r.mods.length > 1 ? fr`Chacun marche sans les autres. Désactive celui dont tu as le moins besoin, ou cherche une autre version.` : fr`Trouvé en ${s.tries} essais. Tu peux le désactiver, ou essayer une autre version.`]
      : r.kind === 'fine' ? [fr`Tout a marché`, inst.host ? fr`Le serveur s'est ouvert avec tous ses mods dans un monde d'essai. Le problème vient sans doute de ton monde : restaure une sauvegarde.` : fr`Minecraft s'est ouvert avec tous tes mods. Si le problème arrive en jouant, relance la recherche avec « Plus tard, en jouant ».`]
      : r.kind === 'without' ? [fr`Le problème ne vient pas d'un mod`, fr`Il est là même sans aucun mod. Regarde plutôt la mémoire, la version du loader ou les arguments Java.`]
      : [fr`Il manque quelque chose à un mod`, fr`Regarde l'explication du plantage : elle dit quel mod ajouter ou changer.`]
    const on = r.mods.filter(m => inst.content.some(c => c.kind === 'mod' && c.file === m.file && c.enabled))
    return <div className="search-card" data-done role="status"><CircleCheck /><div><strong>{title}</strong><p>{text}</p>
      {r.mods.length > 0 && <div className="actions wrap">{on.map(m => <button key={m.file} disabled={live} onClick={() => run(async () => { await api.toggleContent(inst.id, 'mod', m.file, false); if (on.length === 1 || r.mods.length > 1) await api.stopSearch(inst.id); say(fr`${m.title} est désactivé`) })}><X />{fr`Désactiver`}{' '}{m.title}</button>)}</div>}</div>
      <button className="icon" aria-label={fr`Fermer`} onClick={close}><X /></button></div>
  }
  const asking = s.status === 'asking'
  return <div className="search-card" role="status">{asking ? <SearchCheck /> : <LoaderCircle className="spin" />}<div>
    <strong>{s.on === s.total ? fr`Essai ${Math.max(1, s.tries)} : tous les mods` : s.on ? fr`Essai ${s.tries} : ${s.on} mods sur ${s.total}` : fr`Essai ${s.tries} : sans mods`}</strong>
    <p>{asking ? fr`Lance Minecraft, puis dis si le problème est encore là.` : s.auto ? inst.host ? fr`Le serveur s'ouvre dans un monde d'essai. Tu n'as rien à faire.` : fr`Minecraft s'ouvre et se ferme tout seul. Ne touche pas à sa fenêtre.` : fr`Préparation de l'essai…`}</p>
    <progress max={Math.max(1, s.tries + s.left)} value={s.tries} /><small>{s.left > 1 ? fr`Encore ${s.left} essais environ` : fr`Presque fini`} · {s.suspects > 1 ? fr`${s.suspects} mods suspects` : fr`1 mod suspect`}</small>
    <div className="actions wrap">{asking && <><button className="primary" disabled={live} onClick={() => play(inst)}><Play />{fr`Lancer le jeu`}</button>
      <button disabled={live} onClick={() => run(() => api.answerSearch(inst.id, true))}><X />{fr`Encore là`}</button><button disabled={live} onClick={() => run(() => api.answerSearch(inst.id, false))}><Check />{fr`Disparu`}</button></>}
      <button className="link" onClick={close}><Undo2 />{fr`Arrêter et remettre mes mods`}</button></div></div></div>
}
