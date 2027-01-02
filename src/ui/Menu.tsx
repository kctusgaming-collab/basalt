import { Copy, FlaskConical, FolderOpen, Hexagon, Play, Settings2, Square, Star, StarOff, Trash2, UserPlus } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { Instance } from '../shared/types'
import type { Shared } from './common'
import { api } from './lib'

export interface MenuAt { inst: Instance; x: number; y: number }
/** Où ouvrir le menu : sous la souris, ou sur l'élément si le clavier l'a demandé. */
export function menuAt(e: MouseEvent, inst: Instance): MenuAt {
  e.preventDefault()
  const r = e.currentTarget.getBoundingClientRect(), keyboard = !e.clientX && !e.clientY || e.button !== 2 && e.nativeEvent.detail === 0
  return { inst, x: keyboard ? r.left + r.width / 2 : e.clientX, y: keyboard ? r.top + r.height / 2 : e.clientY }
}

/** Menu du clic droit sur une instance, le même dans toutes les interfaces. */
export function InstanceMenu({ at: { inst, x, y }, close, customize, ...p }: Shared & { at: MenuAt; close: () => void; customize?: () => void }) {
  const { state, run, go, play, invite } = p, box = useRef<HTMLDivElement>(null), back = useRef(document.activeElement as HTMLElement | null)
  const live = state.running.includes(inst.id) || state.tasks.some(t => t.instanceId === inst.id && t.stop && t.status === 'running')
  useLayoutEffect(() => {
    const el = box.current!, r = el.getBoundingClientRect()
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(8, y + r.height > innerHeight - 8 ? Math.min(y, innerHeight - 8) - el.offsetHeight : y)}px`
    el.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus({ preventScroll: true })
  }, [x, y])
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close() }
    addEventListener('pointerdown', out, true); addEventListener('wheel', out, true); addEventListener('blur', close); addEventListener('resize', close)
    return () => { removeEventListener('pointerdown', out, true); removeEventListener('wheel', out, true); removeEventListener('blur', close); removeEventListener('resize', close) }
  }, [close])
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); back.current?.focus(); return }
    const all = [...box.current!.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')], n = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? n + 1 : e.key === 'ArrowUp' ? n - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : undefined
    if (to === undefined) return
    e.preventDefault(); all.at(to % all.length)?.focus()
  }
  const item = (icon: ReactNode, label: string, act: () => void, o: { off?: boolean; danger?: boolean } = {}) =>
    <button role="menuitem" className={o.danger ? 'danger' : undefined} disabled={o.off} onClick={() => { close(); act() }}>{icon}{label}</button>
  return <div className="menu" role="menu" aria-label={inst.name} ref={box} onKeyDown={keys} onContextMenu={e => e.preventDefault()}>
    {live ? item(<Square />, fr`Arrêter`, () => void run(() => api.stop(inst.id)), { off: state.stopping.includes(inst.id) }) : item(<Play />, fr`Jouer`, () => play(inst))}
    {state.settings.rust && item(<FlaskConical />, fr`Jouer en Rust`, () => p.rust(inst), { off: live })}
    {item(<Settings2 />, fr`Gérer`, () => go({ page: 'instance', id: inst.id }))}
    {customize && item(<Hexagon />, fr`Personnaliser l'hexagone`, customize)}
    {item(inst.favorite ? <StarOff /> : <Star />, inst.favorite ? fr`Retirer des favoris` : fr`Mettre en favori`, () => void run(() => api.updateInstance(inst.id, { favorite: !inst.favorite })))}
    <hr />
    {item(<UserPlus />, fr`Inviter un ami`, () => invite(inst))}
    {item(<FolderOpen />, fr`Ouvrir le dossier`, () => void run(() => api.openFolder(inst.id)))}
    {item(<Copy />, fr`Dupliquer`, () => void run(async () => { const i = await api.duplicateInstance(inst.id); p.say(fr`${i.name} est prête`) }), { off: live })}
    <hr />
    {item(<Trash2 />, fr`Supprimer l'instance`, () => void run(() => api.deleteInstance(inst.id)), { off: live, danger: true })}
  </div>
}
