import { useEffect, useMemo, useState } from 'react'
import { fr, lang } from '../shared/i18n'
import { statsOf } from '../shared/stats'
import type { PlaySession } from '../shared/types'
import { Emblem } from './Columns'
import { Empty, type Shared } from './common'
import { ago, api } from './lib'

export function duration(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return h ? m ? fr`${h} h ${String(m).padStart(2, '0')}` : fr`${h} h` : fr`${m} min`
}
const short = (t: number) => new Date(t).toLocaleDateString(lang, { day: 'numeric', month: 'short' })
/** Repère rond au-dessus de la plus haute barre, pour que l'axe se lise d'un coup d'œil. */
const ceiling = (s: number) => { const h = s / 3600; return ([1, 2, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100, 120, 168].find(n => n >= h) ?? 168) * 3600 }

/** Temps de jeu par semaine, records et instances les plus jouées. */
export function StatsPage({ state, run, go }: Shared) {
  const [all, setAll] = useState<PlaySession[] | null>(null)
  const live = state.running.length
  useEffect(() => { void run(async () => setAll(await api.sessions())) }, [run, live])
  const s = useMemo(() => all && statsOf(all, Date.now()), [all])
  if (!s) return null
  if (!s.count) return <><div className="head"><h1>{fr`Statistiques`}</h1></div><Empty title={fr`Rien à compter pour l'instant`}><p>{fr`Joue une partie : ton temps de jeu, tes records et tes instances préférées s'afficheront ici.`}</p></Empty></>
  const top = ceiling(Math.max(...s.weeks.map(w => w.seconds))), more = s.week - s.lastWeek, best = s.top[0].seconds
  return <><div className="head"><h1>{fr`Statistiques`}</h1></div>
    <section className="figures">
      <div><small>{fr`Cette semaine`}</small><strong>{duration(s.week)}</strong><small>{Math.abs(more) < 60 ? fr`comme la semaine dernière` : more > 0 ? fr`${duration(more)} de plus que la semaine dernière` : fr`${duration(-more)} de moins que la semaine dernière`}</small></div>
      <div><small>{fr`En tout`}</small><strong>{duration(s.total)}</strong><small>{s.count > 1 ? fr`en ${s.count} parties` : fr`en 1 partie`}</small></div>
      <div><small>{fr`Plus longue partie`}</small><strong>{duration(s.longest!.seconds)}</strong><small className="clip">{s.longest!.name}, {ago(s.longest!.start)}</small></div>
      <div><small>{fr`Jours de suite`}</small><strong>{s.streak}</strong><small>{!s.streak ? fr`joue aujourd'hui pour commencer` : new Date(all!.at(-1)!.start).toDateString() === new Date().toDateString() ? fr`joue demain pour continuer` : fr`joue aujourd'hui pour continuer`}</small></div>
    </section>
    <section><h2>{fr`Temps de jeu par semaine`}</h2>
      <div className="chart" role="img" aria-label={fr`Temps de jeu des 12 dernières semaines. Le détail est dans le tableau sous le graphique.`}>
        {[1, .5, 0].map(n => <div key={n} className="grid" style={{ bottom: `${n * 100}%` }}><small>{n ? duration(top * n) : '0'}</small></div>)}
        <div className="bars">{s.weeks.map((w, n) => <div key={w.start} className="bar" tabIndex={0}><i style={{ height: `${w.seconds / top * 100}%`, animationDelay: `${n * 30}ms` }} /><small>{n % 2 === s.weeks.length % 2 ? '' : short(w.start)}</small>
          <span className="tip"><strong>{duration(w.seconds)}</strong>{fr`Semaine du ${short(w.start)}`}</span></div>)}</div></div>
      <details><summary>{fr`Voir en tableau`}</summary><table className="plain"><thead><tr><th>{fr`Semaine du`}</th><th>{fr`Temps de jeu`}</th></tr></thead><tbody>{[...s.weeks].reverse().map(w => <tr key={w.start}><td>{short(w.start)}</td><td>{duration(w.seconds)}</td></tr>)}</tbody></table></details></section>
    <section><h2>{fr`Instances les plus jouées`}</h2>
      <ol className="ranking">{s.top.slice(0, 8).map(t => { const i = state.instances.find(x => x.id === t.id)
        const row = <><Emblem inst={i ?? { id: t.id }} size={40} /><span className="rank-main"><span className="rank-line"><strong className="clip">{t.name}</strong><small>{i ? t.count > 1 ? fr`${t.count} parties` : fr`1 partie` : fr`supprimée`}</small></span><span className="track"><i style={{ width: `${t.seconds / best * 100}%` }} /></span></span><span className="rank-time">{duration(t.seconds)}</span></>
        return <li key={t.id}>{i ? <button onClick={() => go({ page: 'instance', id: i.id })}>{row}</button> : <div>{row}</div>}</li> })}</ol></section>
    <p className="note">{fr`Basalt lit les journaux de tes instances. Les parties dont Minecraft a effacé le journal avant cette version ne sont pas comptées ici.`}</p>
  </>
}
