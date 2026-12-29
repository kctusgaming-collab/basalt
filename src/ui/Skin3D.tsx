import { useEffect, useRef } from 'react'
import { fr } from '../shared/i18n'
import type { Skin } from '../shared/types'
import { canMove } from './arrange'

type V = [number, number, number]
/** Boîte du personnage : coin bas gauche arrière, taille, place dans l'image, puis celle de la seconde couche. */
interface Box { at: V; size: V; uv: [number, number]; over?: [number, number]; mirror?: boolean; pivot?: number; swing?: number }

/** Les six morceaux, droite et gauche étant celles du personnage. */
function body(slim: boolean, old: boolean) {
  const a = slim ? 3 : 4, two = <T,>(v: T) => old ? undefined : v
  return {
    head: { at: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0], over: [32, 0] } as Box,
    torso: { at: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16], over: two([16, 32]) } as Box,
    rightArm: { at: [-4 - a, 12, -2], size: [a, 12, 4], uv: [40, 16], over: two([40, 32]), pivot: 22, swing: 1 } as Box,
    rightLeg: { at: [-4, 0, -2], size: [4, 12, 4], uv: [0, 16], over: two([0, 32]), pivot: 12, swing: -1 } as Box,
    // Avant Minecraft 1.8, le côté gauche était le miroir du droit.
    leftArm: { at: [4, 12, -2], size: [a, 12, 4], uv: old ? [40, 16] : [32, 48], over: two([48, 48]), mirror: old, pivot: 22, swing: -1 } as Box,
    leftLeg: { at: [0, 0, -2], size: [4, 12, 4], uv: old ? [0, 16] : [16, 48], over: two([0, 48]), mirror: old, pivot: 12, swing: 1 } as Box,
  }
}

const LIGHT = [1, .9, .8, .7, .6]
/** Une copie de l'image par niveau de lumière, pour ne rien recalculer à chaque dessin. */
const shaded = (img: HTMLImageElement) => LIGHT.map(l => {
  const c = document.createElement('canvas')
  c.width = img.width; c.height = img.height
  const g = c.getContext('2d')!
  g.drawImage(img, 0, 0)
  g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgb(8 12 30 / ${1 - l})`; g.fillRect(0, 0, c.width, c.height)
  return c
})

interface Pose { yaw: number; pitch: number; step: number }
function draw(c: HTMLCanvasElement, tex: HTMLCanvasElement[], skin: Pick<Skin, 'slim' | 'old'>, { yaw, pitch, step }: Pose) {
  const g = c.getContext('2d')!, k = c.height / 38, [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)]
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = false
  /** Vue sans perspective : chaque face reste un parallélogramme, que le canvas sait dessiner seul. */
  const see = ([x, y, z]: V): V => { const X = x * cy + z * sy, Z = z * cy - x * sy, Y = y - 16; return [c.width / 2 + X * k, c.height / 2 - (Y * cp - Z * sp) * k, Y * sp + Z * cp] }
  const box = (b: Box) => {
    const [w, h, d] = b.size, angle = (b.swing ?? 0) * step, [ca, sa] = [Math.cos(angle), Math.sin(angle)], v = b.pivot ?? 0
    const layer = ([u, t]: [number, number], grow: number, front: boolean) => {
      // Point de la boîte, de 0 à 1 sur chaque axe.
      const at = (x: number, y: number, z: number): V => {
        const p: V = [b.at[0] - grow + (b.mirror ? 1 - x : x) * (w + 2 * grow), b.at[1] - grow + y * (h + 2 * grow), b.at[2] - grow + z * (d + 2 * grow)]
        return see(b.pivot ? [p[0], v + (p[1] - v) * ca - p[2] * sa, (p[1] - v) * sa + p[2] * ca] : p)
      }
      // Coin haut gauche de l'image, puis les coins à sa droite et dessous.
      const faces: [V, V, V, number, number, number, number][] = [
        [at(0, 1, 1), at(1, 1, 1), at(0, 0, 1), u + d, t + d, w, h], [at(1, 1, 0), at(0, 1, 0), at(1, 0, 0), u + 2 * d + w, t + d, w, h],
        [at(0, 1, 0), at(0, 1, 1), at(0, 0, 0), u, t + d, d, h], [at(1, 1, 1), at(1, 1, 0), at(1, 0, 1), u + d + w, t + d, d, h],
        [at(0, 1, 0), at(1, 1, 0), at(0, 1, 1), u + d, t, w, d], [at(0, 0, 0), at(1, 0, 0), at(0, 0, 1), u + d + w, t, w, d],
      ]
      faces.forEach(([o, r, m, x, y, fw, fh], n) => {
        const [ax, ay, az] = [r[0] - o[0], r[1] - o[1], r[2] - o[2]], [bx, by, bz] = [m[0] - o[0], m[1] - o[1], m[2] - o[2]]
        // Tournée vers nous ? Le dessous est décrit vu d'en haut, et un miroir inverse tout.
        const facing = (ax * by - ay * bx > 0) !== (n === 5) !== !!b.mirror
        if (facing !== front || Math.abs(ax * by - ay * bx) < .01) return
        // Lumière venant d'en haut à gauche, face à nous.
        const nx = ay * bz * k - az * k * by, ny = az * k * bx - ax * bz * k, nz = ax * by - ay * bx, size = Math.hypot(nx, ny, nz) || 1, sign = nz < 0 ? -1 : 1
        const lit = Math.max(0, (nx * -.35 + ny * -.55 + nz * .76) * sign / size)
        g.setTransform(ax / fw, ay / fw, bx / fh, by / fh, o[0], o[1])
        g.drawImage(tex[Math.min(4, Math.floor((1 - lit) * 5))], x, y, fw, fh, -.03, -.03, fw + .06, fh + .06)
      })
    }
    if (b.over) layer(b.over, b === p.head ? .5 : .28, false)
    layer(b.uv, 0, true)
    if (b.over) layer(b.over, b === p.head ? .5 : .28, true)
  }
  const p = body(skin.slim, !!skin.old)
  // Du plus loin au plus proche : un plan sépare toujours deux morceaux, l'ordre est donc exact.
  const left = -sy > 0, [farArm, nearArm] = left ? [p.rightArm, p.leftArm] : [p.leftArm, p.rightArm], [farLeg, nearLeg] = left ? [p.rightLeg, p.leftLeg] : [p.leftLeg, p.rightLeg]
  box(farArm)
  if (pitch >= 0) { box(farLeg); box(nearLeg); box(p.torso); box(p.head) } else { box(p.head); box(p.torso); box(farLeg); box(nearLeg) }
  box(nearArm)
}

const START: Pose = { yaw: -.5, pitch: .16, step: 0 }

/** Personnage en 3D : il se tourne à la souris ou avec les flèches, et marche quand on le survole. */
export function SkinPreview({ skin, src }: { skin: Pick<Skin, 'name' | 'slim' | 'old'>; src: string }) {
  const ref = useRef<HTMLCanvasElement>(null), pose = useRef({ ...START })
  useEffect(() => {
    const c = ref.current!, img = new Image(), { slim, old } = skin
    let tex: HTMLCanvasElement[] | null = null, frame = 0, last = 0, time = 0, spin = 0, held: { id: number; x: number; y: number; t: number } | null = null, over = false, home = false
    const paint = () => { if (tex) draw(c, tex, { slim, old }, pose.current) }
    const tick = (now: number) => {
      const dt = Math.min(50, now - last), p = pose.current; last = now
      const walking = over && !held && !home
      if (walking) time += dt
      p.step += ((walking ? Math.sin(time / 190) * .55 : 0) - p.step) * Math.min(1, dt / 70)
      if (!held) { p.yaw += spin * dt; spin *= .5 ** (dt / 160) }
      if (home) { p.yaw += (START.yaw - p.yaw) * Math.min(1, dt / 90); p.pitch += (START.pitch - p.pitch) * Math.min(1, dt / 90); if (Math.abs(START.yaw - p.yaw) + Math.abs(START.pitch - p.pitch) < .005) home = false }
      paint()
      frame = walking || held || home || Math.abs(spin) > 1e-5 || Math.abs(p.step) > .004 ? requestAnimationFrame(tick) : 0
      if (!frame) { p.step = 0; spin = 0; paint() }
    }
    const wake = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) } }
    const turn = (x: number, y: number) => { const p = pose.current; p.yaw += x; p.pitch = Math.max(-1.2, Math.min(1.2, p.pitch + y)); home = false }
    const on = {
      pointerdown: (e: PointerEvent) => { if (e.button) return; held = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp }; spin = 0; c.setPointerCapture(e.pointerId); wake() },
      pointermove: (e: PointerEvent) => {
        if (held?.id !== e.pointerId) return
        const dx = (e.clientX - held.x) * .012
        turn(dx, (e.clientY - held.y) * .009)
        spin = canMove() ? Math.max(-.012, Math.min(.012, dx / Math.max(8, e.timeStamp - held.t))) : 0
        held = { id: held.id, x: e.clientX, y: e.clientY, t: e.timeStamp }
      },
      // Lâché après une pause : il ne continue pas sur sa lancée.
      pointerup: (e: PointerEvent) => { if (held && e.timeStamp - held.t > 80) spin = 0; held = null },
      lostpointercapture: () => { held = null },
      pointerenter: () => { if (canMove()) { over = true; wake() } },
      pointerleave: () => { over = false },
      dblclick: () => { const { yaw } = pose.current; pose.current.yaw = yaw - Math.round((yaw - START.yaw) / 2 / Math.PI) * 2 * Math.PI; spin = 0; if (canMove()) { home = true; wake() } else { Object.assign(pose.current, START); paint() } },
      keydown: (e: KeyboardEvent) => {
        const by = ({ ArrowLeft: [-.2, 0], ArrowRight: [.2, 0], ArrowUp: [0, -.15], ArrowDown: [0, .15] } as Record<string, [number, number]>)[e.key]
        if (!by) return
        e.preventDefault(); turn(...by); paint()
      },
    }
    for (const [k, f] of Object.entries(on)) c.addEventListener(k, f as EventListener)
    img.onload = () => { tex = shaded(img); paint(); c.dataset.ready = '' }
    img.src = `basalt://app/${src}`
    return () => { img.onload = null; cancelAnimationFrame(frame); for (const [k, f] of Object.entries(on)) c.removeEventListener(k, f as EventListener) }
  }, [src, skin.slim, skin.old])
  return <canvas ref={ref} className="skin3d" width={400} height={480} tabIndex={0} role="img" aria-label={fr`${skin.name}, en 3D. Les flèches le font tourner.`} />
}
