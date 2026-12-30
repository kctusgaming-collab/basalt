import { fr, lang, tr } from '../shared/i18n'
import type { Api, AppState, Events, Instance } from '../shared/types'
declare global {
  interface Window {
    basalt: Api
    basaltPath(f: File): string
    basaltOn<K extends keyof Events>(name: K, fn: (data: Events[K]) => void): () => void
  }
}
/** Les erreurs du moteur arrivent en français : elles sont traduites ici, une fois pour toutes. */
export const api: Api = lang === 'fr' ? window.basalt : Object.fromEntries(Object.entries(window.basalt).map(([name, call]) =>
  [name, (...args: unknown[]) => (call as (...a: unknown[]) => Promise<unknown>)(...args).catch((e: Error) => { throw new Error(tr(e.message)) })])) as unknown as Api
export const on: Window['basaltOn'] = (n, f) => window.basaltOn(n, f)

export function playtime({ playSeconds: s, lastPlayed }: Instance): string {
  if (!lastPlayed) return fr`Jamais joué`
  if (s < 60) return fr`Moins d'une minute de jeu`
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return h ? fr`${h} h ${String(m).padStart(2, '0')} de jeu` : fr`${m} min de jeu`
}
export const compact = (n: number) => new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export const gigas = (mb: number) => `${(mb / 1024).toLocaleString(lang, { maximumFractionDigits: 1 })} ${fr`Go`}`
export const ago = (when: number | string) => {
  const s = (Date.now() - new Date(when).getTime()) / 1000
  const f = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  for (const [unit, n] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) if (s >= n) return f.format(-Math.floor(s / n), unit)
  return fr`à l'instant`
}
export const fileSize = (b: number) => b >= 1073741824 ? gigas(b / 1048576) : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} ${fr`Ko`}` : `${(b / 1048576).toLocaleString(lang, { maximumFractionDigits: 1 })} ${fr`Mo`}`
/** Le lancement direct dans un monde existe depuis Minecraft 1.20. */
export const canQuickPlay = (mc: string) => { const [a, b] = mc.split('.').map(Number); return a > 1 || (a === 1 && b >= 20) }
/** Le moteur parle français : on traduit ce qu'il envoie à l'arrivée. */
export const translated = (s: AppState): AppState => lang === 'fr' ? s : {
  ...s, tasks: s.tasks.map(k => ({ ...k, title: tr(k.title), step: tr(k.step), error: k.error && tr(k.error) })),
  hosts: s.hosts.map(h => ({ ...h, live: { ...h.live, problem: h.live.problem && tr(h.live.problem), restarted: h.live.restarted && { ...h.live.restarted, why: tr(h.live.restarted.why) } } })),
  crashes: Object.fromEntries(Object.entries(s.crashes).map(([id, c]) => [id, { ...c, title: tr(c.title), details: c.details.map(tr) }])),
}
