import { ChevronDown, Ellipsis } from 'lucide-react'
import { useId, useRef, type ReactNode } from 'react'
import { fr } from '../shared/i18n'

export interface MorePage { page: 'worlds' | 'shots' | 'skins' | 'stats'; label: string; icon: ReactNode }
/** Le bouton « Plus » du menu : les pages qui servent moins souvent. Il prend le nom de celle qui est ouverte. */
export function More({ pages, current, open, below }: { pages: MorePage[]; current: string; open: (page: MorePage['page']) => void; below: boolean }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null)
  const on = pages.find(p => p.page === current), label = on?.label ?? fr`Plus`
  const place = () => {
    const b = button.current!.getBoundingClientRect(), p = box.current!, x = below ? b.left : b.right + 8, y = below ? b.bottom + 8 : b.top
    p.style.left = `${Math.max(8, Math.min(x, innerWidth - p.offsetWidth - 8))}px`
    p.style.top = `${Math.max(8, Math.min(y, innerHeight - p.offsetHeight - 8))}px`
  }
  return <><button ref={button} className="nav more" popoverTarget={id} aria-current={on ? 'page' : undefined} title={fr`Plus de pages`}>{on?.icon ?? <Ellipsis />}<span className="clip">{label}</span><ChevronDown className="chevron" /></button>
    <div ref={box} id={id} popover="auto" className="more-pages" onToggle={e => { if (e.newState === 'open') place() }}>
      {pages.map(p => <button key={p.page} aria-current={p === on ? 'page' : undefined} onClick={() => { box.current!.hidePopover(); open(p.page) }}>{p.icon}{p.label}</button>)}</div></>
}
