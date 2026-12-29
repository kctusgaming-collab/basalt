import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { Instance } from '../shared/types'
import type { Shared } from './common'
import { api } from './lib'

/** L'ordre choisi à la main s'il existe, les nouvelles instances devant ; sinon les favorites, puis la dernière partie. */
export function arrange(list: Instance[], order?: string[]): Instance[] {
  if (!order) return [...list].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))
  const at = new Map(order.map((id, n) => [id, n]))
  return [...list].sort((a, b) => (at.get(a.id) ?? -1) - (at.get(b.id) ?? -1))
}
/** Remet une partie des instances, dans son nouvel ordre, à la place qu'elle occupait parmi toutes. */
export function merge(all: string[], part: string[]): string[] {
  const moved = new Set(part), next = part[Symbol.iterator]()
  return all.map(id => moved.has(id) ? next.next().value! : id)
}
export const canMove = () => matchMedia('(prefers-reduced-motion: no-preference)').matches && document.documentElement.dataset.motion !== 'off'

interface Slot { el: HTMLElement; id: string; x: number; y: number; w: number; h: number }
const scroller = (el: HTMLElement | null): HTMLElement | null => !el ? null : el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY) ? el : scroller(el.parentElement)

/**
 * Range des éléments en les faisant glisser, ou avec Alt et une flèche.
 * Chaque élément porte `data-sort={id}` ; `list` peut n'être qu'une partie des instances.
 */
export function useArrange(box: RefObject<HTMLElement | null>, list: Instance[], { state, run }: Pick<Shared, 'state' | 'run'>, axis?: 'x' | 'y', off?: boolean) {
  const [draft, setDraft] = useState<string[]>()
  const { order } = state.settings
  const stored = order?.join()
  const shown = draft ? arrange(list, draft) : list, ids = shown.map(i => i.id)
  /** Élément à ramener en douceur à sa place, une fois la liste redessinée. */
  const settle = useRef<{ id: string; x: number; y: number; focus?: boolean } | null>(null)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  useEffect(() => setDraft(undefined), [stored])
  useLayoutEffect(() => {
    const s = settle.current, el = s && box.current?.querySelector<HTMLElement>(`[data-sort="${CSS.escape(s.id)}"]`)
    settle.current = null
    if (!s || !el) return
    if (s.focus) (el.matches('button') ? el : el.querySelector('button'))?.focus()
    if (canMove() && (s.x || s.y)) { el.style.zIndex = '3'; el.animate([{ transform: `translate(${s.x}px, ${s.y}px) scale(1.05)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .3, 1)' }).onfinish = () => { el.style.zIndex = '' } }
  }, [draft])

  const save = (next: string[]) => {
    const full = merge(arrange(state.instances, order).map(i => i.id), next)
    setDraft(full)
    void run(() => api.saveSettings({ order: full })).then(ok => { if (!ok) setDraft(undefined) })
  }

  const onPointerDown = (e: PointerEvent) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('[data-sort]'), root = box.current
    if (off || !item || !root || e.button || e.ctrlKey || ids.length < 2 || !root.contains(item)) return
    stop.current?.()
    const id = item.dataset.sort!, sx = e.clientX, sy = e.clientY, area = axis === 'x' ? root : scroller(root)
    let slots: Slot[] = [], from = -1, to = -1, x = sx, y = sy, frame = 0, startX = 0, startY = 0, on = false
    const paint = () => {
      const s = slots[from], left = (area?.scrollLeft ?? 0) - startX, top = (area?.scrollTop ?? 0) - startY
      const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
      // On reste près des places existantes : sinon la page s'agrandirait en suivant la souris.
      const dx = axis === 'y' ? 0 : clamp(x - sx + left, Math.min(...slots.map(p => p.x)) - s.x - 24, Math.max(...slots.map(p => p.x)) - s.x + 24)
      const dy = axis === 'x' ? 0 : clamp(y - sy + top, Math.min(...slots.map(p => p.y)) - s.y - 24, Math.max(...slots.map(p => p.y)) - s.y + 24)
      const far = (p: Slot) => Math.hypot(p.x + p.w / 2 - s.x - s.w / 2 - dx, p.y + p.h / 2 - s.y - s.h / 2 - dy)
      to = slots.reduce((best, p, n) => far(p) < far(slots[best]) - .5 ? n : best, 0)
      slots.forEach((p, n) => {
        if (n === from) { p.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.05)`; return }
        const goal = slots[n > from && n <= to ? n - 1 : n < from && n >= to ? n + 1 : n]
        p.el.style.transform = goal === p ? '' : `translate(${goal.x - p.x}px, ${goal.y - p.y}px)`
      })
      return [dx, dy]
    }
    const roll = () => {
      frame = requestAnimationFrame(roll)
      if (!area) return
      const r = area.getBoundingClientRect(), near = (v: number, a: number, b: number) => v < a + 48 ? v - a - 48 : v > b - 48 ? v - b + 48 : 0
      const by = axis === 'x' ? near(x, r.left, r.right) : near(y, r.top, r.bottom)
      if (by) { area.scrollBy(axis === 'x' ? by / 4 : 0, axis === 'x' ? 0 : by / 4); paint() }
    }
    const move = (m: globalThis.PointerEvent) => {
      x = m.clientX; y = m.clientY
      if (!on) {
        if (Math.hypot(x - sx, y - sy) < 7) return
        const els = [...root.querySelectorAll<HTMLElement>('[data-sort]')]
        slots = els.map(el => { const r = el.getBoundingClientRect(); return { el, id: el.dataset.sort!, x: r.left, y: r.top, w: r.width, h: r.height } })
        from = slots.findIndex(s => s.id === id)
        if (from < 0) return end()
        on = true; startX = area?.scrollLeft ?? 0; startY = area?.scrollTop ?? 0
        root.dataset.sorting = ''; item.dataset.held = ''; document.documentElement.dataset.grabbing = ''
        roll()
      }
      paint()
    }
    const end = () => {
      cancelAnimationFrame(frame)
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', end); removeEventListener('keydown', key, true); removeEventListener('blur', end)
      delete root.dataset.sorting; delete item.dataset.held; delete document.documentElement.dataset.grabbing
      for (const s of slots) s.el.style.transform = ''
      stop.current = null
    }
    const up = () => {
      if (!on) return end()
      const [dx, dy] = paint(), s = slots[from], goal = slots[to], next = slots.map(p => p.id)
      next.splice(to, 0, ...next.splice(from, 1))
      end()
      // Lâcher n'est pas cliquer.
      const mute = (c: Event) => { c.stopPropagation(); c.preventDefault() }
      addEventListener('click', mute, { capture: true, once: true }); setTimeout(() => removeEventListener('click', mute, true))
      if (from === to) { if (canMove()) s.el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(1.05)` }, { transform: 'none' }], { duration: 200, easing: 'ease-out' }); return }
      settle.current = { id, x: s.x + dx - goal.x, y: s.y + dy - goal.y }
      save(next)
    }
    const key = (k: globalThis.KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); k.preventDefault(); end() } }
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', end); addEventListener('keydown', key, true); addEventListener('blur', end)
    stop.current = end
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-sort]')?.dataset.sort
    if (off || !e.altKey || !by || !id) return
    e.preventDefault()
    const n = ids.indexOf(id), next = [...ids]
    if (n < 0 || !next[n + by]) return
    next.splice(n + by, 0, ...next.splice(n, 1))
    settle.current = { id, x: 0, y: 0, focus: true }
    save(next)
  }
  return { list: shown, sorting: { onPointerDown, onKeyDown } }
}
