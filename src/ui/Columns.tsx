import type { Art, Instance } from '../shared/types'

function hash(seed: string): number {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0
  return (h ^ (h >>> 13)) >>> 0
}
const cache = new Map<string, string>()

/** Dessine un champ de colonnes de basalte. La même graine donne toujours le même paysage. */
function landscape(seed: string, width: number, height: number, W: number): string {
  const key = `${seed}/${width}/${W}`
  const known = cache.get(key)
  if (known) return known
  const h = hash(seed), hue = h % 360, D = W * 0.42
  const p = [h % 7, (h >>> 5) % 11, (h >>> 9) % 13, (h >>> 13) % 5]
  const noise = (x: number, y: number) =>
    Math.sin(x * 0.31 + p[0]) * 0.45 + Math.sin(x * 0.13 - y * 0.6 + p[1]) * 0.4 + Math.sin(x * 1.9 + y * 2.7 + p[2]) * 0.22
  const cells: { x: number; y: number; t: number; n: number }[] = []
  for (let i = -1; i * 1.5 * W < width + W; i++) for (let j = 0; j < 9; j++) {
    const y = height * 0.5 + j * 2 * D + (i % 2 ? D : 0), n = noise(i, j)
    cells.push({ x: i * 1.5 * W, y, t: y - (n + 0.6) * height * (0.27 - j * 0.02), n })
  }
  cells.sort((a, b) => a.y - b.y)
  const f = (n: number) => n.toFixed(1), H = height + 20
  const body = cells.map(({ x, y, t, n }) => {
    const near = Math.min(1, Math.max(0, (y - height * 0.5) / (height * 0.6)))
    const c = (s: number, l: number) => `hsl(${hue} ${s}% ${l.toFixed(0)}%)`
    const l = 22 + near * 8
    return `<path d="M${f(x - W)} ${f(t)}L${f(x - W / 2)} ${f(t + D)}V${H}H${f(x - W)}Z" fill="${c(20, l)}"/>` +
      `<path d="M${f(x - W / 2)} ${f(t + D)}H${f(x + W / 2)}V${H}H${f(x - W / 2)}Z" fill="${c(20, l + 8)}"/>` +
      `<path d="M${f(x + W / 2)} ${f(t + D)}L${f(x + W)} ${f(t)}V${H}H${f(x + W / 2)}Z" fill="${c(20, l - 6)}"/>` +
      `<path d="M${f(x - W)} ${f(t)}L${f(x - W / 2)} ${f(t - D)}H${f(x + W / 2)}L${f(x + W)} ${f(t)}L${f(x + W / 2)} ${f(t + D)}H${f(x - W / 2)}Z" fill="${c(30, 44 + near * 10 + n * 14)}"/>`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice"><rect width="${width}" height="${height}" fill="hsl(${hue} 24% 15%)"/>${body}</svg>`
  const url = `data:image/svg+xml,${encodeURIComponent(svg)}`
  if (cache.size > 200) cache.clear()
  cache.set(key, url)
  return url
}

type Rgb = [number, number, number]
interface Palette { sky: [string, string]; sun: [x: number, y: number, r: number, color: string]; rock: [string, string, string, string]; gap: number; water: string; stars?: boolean }
/** Moments de la journée des grands décors : aube, jour, nuit, neige, lave et crépuscule. */
const PALETTES: Palette[] = [
  { sky: ['#2b3a67', '#f3a683'], sun: [.63, .44, 74, '#ffe3b8'], rock: ['#e8a07a', '#3a3350', '#544565', '#2a2540'], gap: .63, water: '#c98a86' },
  { sky: ['#4fa3c7', '#d9f0ec'], sun: [.3, .2, 46, '#fffbe6'], rock: ['#8fc26a', '#3f5560', '#577280', '#2f424c'], gap: .42, water: '#7cc3cf' },
  { sky: ['#0a1024', '#2f4a78'], sun: [.72, .2, 40, '#e9eefc'], rock: ['#6f8fd0', '#141d38', '#1f2c50', '#0d1428'], gap: .66, water: '#28406b', stars: true },
  { sky: ['#8fb4d6', '#f1f6fa'], sun: [.7, .26, 50, '#ffffff'], rock: ['#ffffff', '#5b6f86', '#7a90a8', '#46586d'], gap: .6, water: '#c4dbe8' },
  { sky: ['#2a0f1e', '#d9512c'], sun: [.5, .5, 96, '#ffc46b'], rock: ['#ff8a3d', '#2a1420', '#43202a', '#1b0c16'], gap: .5, water: '#ffab4a' },
  { sky: ['#5b4a9c', '#f2c6de'], sun: [.36, .38, 58, '#fff0f4'], rock: ['#d9a7dd', '#4a3f78', '#6a5a9a', '#372e5e'], gap: .38, water: '#c79bcb' },
]
const rgb = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) as Rgb
const blend = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}` }

/** Deux graines proches donnent deux décors différents. */
const mix = (h: number) => { h = Math.imul(h ^ h >>> 16, 0x45d9f3b); h = Math.imul(h ^ h >>> 16, 0x45d9f3b); return (h ^ h >>> 16) >>> 0 }

/** Grand décor d'une instance : cinq plans de colonnes sous un ciel, du plus lointain au plus proche. */
function scene(seed: string, scale: number, palette?: number, crop?: [x: number, y: number, side: number]): string {
  const key = `scene/${seed}/${scale}/${palette}/${crop}`, known = cache.get(key)
  if (known) return known
  const W = 1600, H = 1000, h = mix(hash(seed)), P = PALETTES[palette ?? h % PALETTES.length], s = (h >>> 6) % 997 / 9, gap = P.gap + ((h >>> 14) % 9 - 4) / 60
  const canvas = document.createElement('canvas')
  canvas.width = Math.round((crop?.[2] ?? W) * scale); canvas.height = Math.round((crop?.[2] ?? H) * scale)
  const g = canvas.getContext('2d')!
  g.scale(scale, scale)
  if (crop) g.translate(-crop[0], -crop[1])
  const sky = g.createLinearGradient(0, 0, 0, H * .62)
  sky.addColorStop(0, P.sky[0]); sky.addColorStop(1, P.sky[1])
  g.fillStyle = sky; g.fillRect(0, 0, W, H)
  const disc = (x: number, y: number, r: number, color: string) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill() }
  if (P.stars) for (let i = 1; i < 70; i++) { const r = (k: number) => { const v = Math.abs(Math.sin(i * k + s) * 43758.5); return v - Math.floor(v) }; disc(r(12.9) * W, r(78.2) * H * .5, 1 + r(3.3) * 1.3, `rgb(255 255 255 / ${.3 + r(5) * .6})`) }
  disc(gap === P.gap ? P.sun[0] * W : (P.sun[0] + gap - P.gap) * W, P.sun[1] * H, P.sun[2], P.sun[3])
  const wave = (x: number, k: number) => Math.sin(x * .9 + k) * .5 + Math.sin(x * .37 + k * 2.1) * .7 + Math.sin(x * 2.3 + k * 3.7) * .28
  for (let l = 0; l < 5; l++) {
    const t = l / 4, w = 15 + t * t * 52, d = w * .36, haze = (1 - t) * .8, tone = (c: string) => blend(c, P.sky[1], haze)
    const [left, front, right] = [tone(P.rock[1]), tone(P.rock[2]), tone(P.rock[3])]
    for (let j = 0; j < (l < 2 ? 2 : 3); j++) for (let i = -1; i * 1.5 * w < W + w; i++) {
      const x = i * 1.5 * w, n = wave(x / (w * 5) + l * 3 + j * .35, s + l * 1.7) + wave(i * 1.7 + j, s) * .16, amp = H * (.17 - .03 * t)
      // Une vallée laisse voir le soleil.
      const top = H * (.5 + t * .4) + j * 2 * d + (i % 2 ? d : 0) - (n + .75) * amp * .62 + Math.exp(-(((x / W - gap) / .23) ** 2)) * amp * 1.15 * (1 - t * .25)
      const face = (color: string, p: number[]) => { g.fillStyle = color; g.beginPath(); for (let q = 0; q < p.length; q += 2) g.lineTo(p[q], p[q + 1]); g.fill() }
      face(left, [x - w, top, x - w / 2 + .5, top + d, x - w / 2 + .5, H, x - w, H])
      face(front, [x - w / 2, top + d, x + w / 2 + .5, top + d, x + w / 2 + .5, H, x - w / 2, H])
      face(right, [x + w / 2, top + d, x + w, top, x + w, H, x + w / 2, H])
      face(tone(blend(P.rock[0], P.rock[1], Math.max(0, Math.min(.55, .25 - n * .25)))), [x - w, top, x - w / 2, top - d, x + w / 2, top - d, x + w, top, x + w / 2, top + d, x - w / 2, top + d])
    }
    if (l === 1) { g.fillStyle = P.water; g.fillRect(0, H * .63, W, H) }
  }
  const url = canvas.toDataURL('image/webp', .9)
  if (cache.size > 200) cache.clear()
  cache.set(key, url)
  return url
}

let classic = false
/** L'interface classique garde ses paysages d'origine. */
export const useClassicArt = (on: boolean) => { classic = on }

/** Un autre paysage de la même instance part d'une autre graine. */
const grow = (id: string, art?: Art) => art?.variant ? `${id}#${art.variant}` : id

export const Landscape = ({ seed, art, wide }: { seed: string; art?: Art; wide?: boolean }) =>
  <img className="landscape" alt="" draggable={false} src={art?.image ?? (classic ? wide ? landscape(seed, 1200, 300, 30) : landscape(seed, 400, 200, 22) : scene(grow(seed, art), wide ? 1.25 : .3, art?.scene))} />

export const Emblem = ({ inst, size }: { inst: Pick<Instance, 'id' | 'icon' | 'art'>; size: number }) =>
  <img className="emblem" alt="" draggable={false} width={size} height={size} src={inst.icon ?? inst.art?.image ?? (classic ? landscape(inst.id, 64, 64, 12) : scene(grow(inst.id, inst.art), .2, inst.art?.scene, [480, 180, 760]))} />
