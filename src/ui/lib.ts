import type { Api, Events, Instance, SearchHit } from '../shared/types'
declare global {
  interface Window {
    basalt: Api
    basaltPath(f: File): string
    basaltOn<K extends keyof Events>(name: K, fn: (data: Events[K]) => void): () => void
  }
}
export const api = window.basalt
export const on: Window['basaltOn'] = (n, f) => window.basaltOn(n, f)

export function playtime({ playSeconds: s, lastPlayed }: Instance): string {
  if (!lastPlayed) return 'Jamais joué'
  if (s < 60) return "Moins d'une minute de jeu"
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return h ? `${h} h ${String(m).padStart(2, '0')} de jeu` : `${m} min de jeu`
}
export const compact = (n: number) => new Intl.NumberFormat('fr', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export const gigas = (mb: number) => `${(mb / 1024).toLocaleString('fr', { maximumFractionDigits: 1 })} Go`
export const projectUrl = (h: SearchHit, kind: string) => `https://modrinth.com/${kind}/${h.slug}`
export const ago = (t: number | string) => {
  const s = (Date.now() - new Date(t).getTime()) / 1000
  const f = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' })
  for (const [unit, n] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) if (s >= n) return f.format(-Math.floor(s / n), unit)
  return "à l'instant"
}
export const fileSize = (b: number) => b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1048576).toLocaleString('fr', { maximumFractionDigits: 1 })} Mo`
/** Le lancement direct dans un monde existe depuis Minecraft 1.20. */
export const canQuickPlay = (mc: string) => { const [a, b] = mc.split('.').map(Number); return a > 1 || (a === 1 && b >= 20) }
