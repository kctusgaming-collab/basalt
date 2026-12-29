import type { Instance } from '../shared/types'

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

export const Landscape = ({ seed, wide }: { seed: string; wide?: boolean }) =>
  <img className="landscape" alt="" draggable={false} src={wide ? landscape(seed, 1200, 300, 30) : landscape(seed, 400, 200, 22)} />

export const Emblem = ({ inst, size }: { inst: Pick<Instance, 'id' | 'icon'>; size: number }) =>
  <img className="emblem" alt="" draggable={false} width={size} height={size} src={inst.icon ?? landscape(inst.id, 64, 64, 12)} />
