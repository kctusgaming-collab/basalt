import { LoaderCircle, Play, Square, X } from 'lucide-react'
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { fr } from '../shared/i18n'
import type { AppState, ContentKind, Instance, Loader, ProjectKind } from '../shared/types'
import { api } from './lib'

export type View =
  | { page: 'home' | 'library' | 'shots' | 'skins' | 'stats' | 'worlds' }
  | { page: 'servers'; tab?: 'play' | 'mine' }
  | { page: 'settings'; tab?: SettingsTab }
  | { page: 'discover'; target?: string; kind?: ProjectKind; open?: string; from?: string; query?: string; /** Ouvre l'onglet « Mes listes ». */ lists?: boolean }
  | { page: 'host'; id: string; tab?: HostTab; focus?: string }
  | { page: 'projects'; open?: string; from?: string }
  /** focus : projet à retrouver dans la liste du contenu. */
  | { page: 'instance'; id: string; tab?: Tab; focus?: string }
export type Tab = 'content' | 'worlds' | 'shots' | 'logs' | 'settings'
export type SettingsTab = 'look' | 'game' | 'backups' | 'account' | 'advanced'
export type HostTab = 'home' | 'console' | 'players' | 'content' | 'worlds' | 'rules' | 'settings'
/** Page où gérer ce contenu : une instance, ou un serveur du joueur. */
export const contentOf = (i: Instance, focus?: string): View => i.host ? { page: 'host', id: i.id, tab: 'content', focus } : { page: 'instance', id: i.id, tab: 'content', focus }
export type Run = (fn: () => Promise<unknown>) => Promise<boolean>
export interface Shared { state: AppState; go: (v: View) => void; run: Run; play: (i: Instance, world?: string, server?: string) => void; say: (text: string) => void; report: (id?: string) => void; menu: (e: MouseEvent, i: Instance) => void; invite: (i: Instance, serverId?: string) => void; rust: (i: Instance) => void }

export const KIND_ONE: Record<ContentKind, string> = { mod: fr`Mod`, resourcepack: fr`Pack de textures`, shader: fr`Shader` }
export const LOADERS: [Loader, string][] = [['fabric', 'Fabric'], ['neoforge', 'NeoForge'], ['forge', 'Forge'], ['quilt', 'Quilt'], ['vanilla', fr`Sans mods`]]
export const PAPER: [Loader, string] = ['paper', 'Paper']
export const loaderName = (i: { loader: string }) => [...LOADERS, PAPER].find(([l]) => l === i.loader)?.[1] ?? i.loader

/** `steady` : centrée à l'ouverture, puis seul le bas bouge quand le contenu change de taille. */
export function Dialog({ title, close, children, steady }: { title: string; close: () => void; children: ReactNode; steady?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    if (!steady) return
    const pin = () => {
      d.style.margin = d.style.maxHeight = ''
      // Sans getBoundingClientRect : l'animation d'ouverture fausserait la mesure.
      const top = d.offsetTop
      d.style.margin = `${top}px auto auto`
      d.style.maxHeight = `calc(100vh - ${top + 16}px)`
    }
    pin()
    addEventListener('resize', pin)
    return () => removeEventListener('resize', pin)
  }, [steady])
  return <dialog ref={ref} onClose={close} aria-label={title}>
    <div className="dialog-head"><h2>{title}</h2><button className="icon" aria-label={fr`Fermer`} onClick={() => ref.current?.close()}><X /></button></div>
    {children}
  </dialog>
}

export function PlayButton({ inst, state, play, run, small }: { inst: Instance; small?: boolean } & Shared) {
  const task = state.tasks.find(t => t.instanceId === inst.id && t.status === 'running'), live = state.running.includes(inst.id) || !!task?.stop
  const [label, icon, act] = state.stopping.includes(inst.id) ? [fr`Arrêt en cours…`, <LoaderCircle className="spin" />, undefined] as const
    : live && task && !task.stop ? [fr`Préparation…`, <LoaderCircle className="spin" />, undefined] as const
    : live ? [fr`Arrêter`, <Square />, () => run(() => api.stop(inst.id))] as const
    : [fr`Jouer`, <Play />, () => play(inst)] as const
  return <button className={`play${live ? ' stop' : ''}${small ? ' small' : ''}`} disabled={!act} onClick={act}
    aria-label={small ? `${label} : ${inst.name}` : undefined} title={small ? label : undefined}>{icon}{!small && label}</button>
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>
export const Tabs = <T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (t: T) => void }) =>
  <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}>{l}</button>)}</div>
