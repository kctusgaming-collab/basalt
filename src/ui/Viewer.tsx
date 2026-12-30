import { ChevronLeft, ChevronRight, Copy, Crop, ExternalLink, Mountain, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, Screenshot } from '../shared/types'
import { ago, api } from './lib'
import { PickInstance } from './Target'

export type Shot = Screenshot & { inst: Instance }
interface Box { x: number; y: number; w: number; h: number }
const RATIOS: [string, number | undefined][] = [[fr`Libre`, undefined], ['16:9', 16 / 9], [fr`Carré`, 1]]
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
/** Plus petite partie que l'on peut garder. */
const MIN = .05

/** Plus grand cadre centré de cette forme. `shape` : largeur sur hauteur de l'image. */
export function frame(ratio: number | undefined, shape: number): Box {
  if (!ratio) return { x: .1, y: .1, w: .8, h: .8 }
  const w = Math.min(1, ratio / shape), h = Math.min(1, shape / ratio)
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
}
/** Déplace le coin `corner` (gauche/droite, haut/bas) ; le coin opposé ne bouge pas. */
export function stretch(b: Box, left: boolean, top: boolean, dx: number, dy: number, ratio: number | undefined, shape: number): Box {
  const maxW = left ? b.x + b.w : 1 - b.x, maxH = top ? b.y + b.h : 1 - b.y
  let w = clamp(b.w + (left ? -dx : dx), MIN, maxW), h = clamp(b.h + (top ? -dy : dy), MIN, maxH)
  if (ratio) { w = Math.min(w, maxH * ratio / shape); h = w * shape / ratio }
  return { x: left ? b.x + b.w - w : b.x, y: top ? b.y + b.h - h : b.y, w, h }
}

function Cropper({ box, set, ratio, shape }: { box: Box; set: (b: Box) => void; ratio?: number; shape: number }) {
  const from = useRef<{ x: number; y: number; box: Box; w: number; h: number; corner?: string } | null>(null)
  const down = (e: PointerEvent<HTMLElement>, corner?: string) => {
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    const area = e.currentTarget.closest('.viewer-image')!.getBoundingClientRect()
    from.current = { x: e.clientX, y: e.clientY, box, w: area.width, h: area.height, corner }
  }
  const move = (e: PointerEvent) => {
    const f = from.current
    if (!f) return
    const dx = (e.clientX - f.x) / f.w, dy = (e.clientY - f.y) / f.h
    set(f.corner ? stretch(f.box, f.corner.includes('w'), f.corner.includes('n'), dx, dy, ratio, shape) : { ...f.box, x: clamp(f.box.x + dx, 0, 1 - f.box.w), y: clamp(f.box.y + dy, 0, 1 - f.box.h) })
  }
  const up = () => { from.current = null }
  const keys = (e: KeyboardEvent) => {
    const [dx, dy] = ({ ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, -.02], ArrowDown: [0, .02] } as Record<string, [number, number]>)[e.key] ?? []
    if (dx === undefined) return
    e.preventDefault(); e.stopPropagation()
    set(e.shiftKey ? stretch(box, false, false, dx || (ratio ? dy : 0), dy, ratio, shape) : { ...box, x: clamp(box.x + dx, 0, 1 - box.w), y: clamp(box.y + dy, 0, 1 - box.h) })
  }
  return <div className="crop" role="group" tabIndex={0} aria-label={fr`Partie à garder. Flèches pour déplacer, Maj et flèches pour agrandir.`} style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
    onKeyDown={keys} onPointerDown={e => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    {['nw', 'ne', 'sw', 'se'].map(c => <i key={c} data-corner={c} onPointerDown={e => down(e, c)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />)}</div>
}

/** Une capture en grand : passer d'une image à l'autre, recadrer, mettre en décor. */
export function Viewer({ shots, at, instances, reload, close }: { shots: Shot[]; at: string; instances: Instance[]; reload: () => Promise<unknown>; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState(at)
  const [shape, setShape] = useState(16 / 9)
  const [box, setBox] = useState<Box | null>(null)
  const [ratio, setRatio] = useState<number>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const n = Math.max(0, shots.findIndex(s => s.url === url)), shot = shots[n] as Shot | undefined
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal() }, [])
  useEffect(() => { if (!shot) ref.current?.close() }, [shot])
  useEffect(() => { if (!text) return; const t = setTimeout(() => setText(''), 4000); return () => clearTimeout(t) }, [text])
  if (!shot) return <dialog ref={ref} onClose={close} />
  const go = (d: number) => { if (box || shots.length < 2) return; setUrl(shots[(n + d + shots.length) % shots.length].url) }
  // Les messages de Basalt seraient cachés derrière cette fenêtre : elle montre les siens.
  const act = async (fn: () => Promise<unknown>, done?: string) => { setBusy(true); try { await fn(); if (done) setText(done) } catch (e) { setText((e as Error).message) } setBusy(false) }
  const trash = () => act(async () => { const next = shots[n + 1] ?? shots[n - 1]; await api.screenshot(shot.inst.id, shot.file, 'trash'); if (next) setUrl(next.url); await reload() }, fr`Dans la corbeille`)
  const cut = () => act(async () => { const file = await api.cropScreenshot(shot.inst.id, shot.file, box!); setBox(null); await reload(); setUrl(`basalt://app/shot/${shot.inst.id}/${encodeURIComponent(file)}`) }, fr`Image recadrée. L'original est toujours là.`)
  const dress = (i: Instance) => act(() => api.screenshotArt(shot.inst.id, shot.file, i.id), fr`C'est maintenant le décor de ${i.name}`)
  return <dialog className="viewer" ref={ref} aria-label={fr`Capture en grand`} onClose={e => { if (e.target === ref.current) close() }} onCancel={e => { if (box && e.target === ref.current) { e.preventDefault(); setBox(null) } }}
    onKeyDown={e => { if ((e.target as Element).closest('dialog') !== ref.current) return; if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1) }}>
    <header><div className="row-text"><strong className="clip">{shot.inst.name}</strong><small>{ago(shot.taken)}{shots.length > 1 && ` · ${n + 1}/${shots.length}`}</small></div>
      {box ? <><div className="segments three">{RATIOS.map(([l, r]) => <label key={l}><input type="radio" name="ratio" checked={ratio === r} onChange={() => { setRatio(r); setBox(frame(r, shape)) }} />{l}</label>)}</div>
        <button onClick={() => setBox(null)}>{fr`Annuler`}</button><button className="primary" disabled={busy} onClick={cut}><Crop />{fr`Enregistrer`}</button></>
        : <><button disabled={busy} onClick={() => { setRatio(undefined); setBox(frame(undefined, shape)) }}><Crop />{fr`Recadrer`}</button>
          <button disabled={busy} onClick={() => instances.length > 1 ? setPicking(true) : void dress(shot.inst)}><Mountain />{fr`Mettre en décor`}</button>
          <button className="icon" title={fr`Copier l'image`} aria-label={fr`Copier l'image`} disabled={busy} onClick={() => act(() => api.screenshot(shot.inst.id, shot.file, 'copy'), fr`Image copiée`)}><Copy /></button>
          <button className="icon" title={fr`Ouvrir dans une autre application`} aria-label={fr`Ouvrir dans une autre application`} onClick={() => act(() => api.screenshot(shot.inst.id, shot.file, 'open'))}><ExternalLink /></button>
          <button className="icon" title={fr`Mettre à la corbeille`} aria-label={fr`Mettre à la corbeille`} disabled={busy} onClick={trash}><Trash2 /></button></>}
      <button className="icon" title={fr`Fermer`} aria-label={fr`Fermer`} onClick={() => ref.current!.close()}><X /></button></header>
    <div className="viewer-stage">
      <button className="icon" aria-label={fr`Capture précédente`} disabled={!!box || shots.length < 2} onClick={() => go(-1)}><ChevronLeft /></button>
      <div className="viewer-image" data-cropping={!!box || undefined}><img src={shot.url} alt="" draggable={false} onLoad={e => setShape(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} />
        {box && <Cropper box={box} set={setBox} ratio={ratio} shape={shape} />}</div>
      <button className="icon" aria-label={fr`Capture suivante`} disabled={!!box || shots.length < 2} onClick={() => go(1)}><ChevronRight /></button></div>
    <p role="status">{text}</p>
    {picking && <PickInstance title={fr`Décor de quelle instance ?`} list={[['', [shot.inst, ...instances.filter(i => i.id !== shot.inst.id)]]]} pick={i => void dress(i)} close={() => setPicking(false)} />}
  </dialog>
}
