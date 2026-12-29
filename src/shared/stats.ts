import type { PlaySession } from './types'

export interface Stats {
  total: number; week: number; lastWeek: number; count: number
  longest?: PlaySession
  /** Jours de suite avec au moins une partie, jusqu'à aujourd'hui ou hier. */
  streak: number
  weeks: { start: number; seconds: number }[]
  top: { id: string; name: string; seconds: number; count: number }[]
}
const day = (t: number, add = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime() }
/** Lundi de la semaine, à minuit, dans le fuseau du joueur. */
const monday = (t: number, add = 0) => day(t, -((new Date(t).getDay() + 6) % 7) + add * 7)

export function statsOf(all: PlaySession[], now: number, weeks = 12): Stats {
  const sum = (l: PlaySession[]) => l.reduce((s, x) => s + x.seconds, 0), from = monday(now), before = monday(now, -1)
  const days = new Set(all.map(s => day(s.start)))
  let streak = 0
  for (let n = days.has(day(now)) ? 0 : -1; days.has(day(now, n)); n--) streak++
  const top = new Map<string, Stats['top'][number]>()
  for (const s of all) { const t = top.get(s.id) ?? { id: s.id, name: s.name, seconds: 0, count: 0 }; t.seconds += s.seconds; t.count++; t.name = s.name; top.set(s.id, t) }
  return {
    total: sum(all), count: all.length, week: sum(all.filter(s => s.start >= from)), lastWeek: sum(all.filter(s => s.start >= before && s.start < from)),
    longest: all.reduce<PlaySession | undefined>((m, s) => !m || s.seconds > m.seconds ? s : m, undefined), streak,
    weeks: Array.from({ length: weeks }, (_, n) => { const a = monday(now, n - weeks + 1), b = monday(now, n - weeks + 2); return { start: a, seconds: sum(all.filter(s => s.start >= a && s.start < b)) } }),
    top: [...top.values()].sort((a, b) => b.seconds - a.seconds),
  }
}
