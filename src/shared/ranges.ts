import type { Instance, OwnProject, OwnVersion } from './types'

/** Compare « 1.2.0 », « 1.2.0-beta.2+1.21.11 »… : à numéro égal, une version finale passe devant une bêta. */
export function compareNumbers(a: string, b: string): number {
  const cut = (v: string) => { const [n, ...pre] = v.replace(/^v/i, '').split('+')[0].split('-'); return [n.split('.').map(x => parseInt(x) || 0), pre.join('-')] as const }
  const [x, p] = cut(a), [y, q] = cut(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return p === q ? 0 : !p ? 1 : !q ? -1 : p.localeCompare(q, 'en', { numeric: true })
}

const same = (a: string, b: string, parts: number) => { const x = a.split('.'), y = b.split('.'); return Array.from({ length: parts }, (_, i) => (x[i] ?? '0') === (y[i] ?? '0')).every(Boolean) }
const terms = (r: string) => r.trim().replace(/([<>=~^])\s+/g, '$1').split(/\s+/).filter(Boolean)
const intervals = (r: string) => r.split(/,(?=\s*[[(])/).map(p => /^\s*([[(])\s*([^,\])]*?)\s*(?:(,)\s*([^\])]*?)\s*)?([\])])\s*$/.exec(p))
const isInterval = (r: string) => /^\s*[[(]/.test(r)

function term(t: string, mc: string): boolean {
  const [, op = '=', raw] = /^(>=|<=|>|<|=|~|\^)?(.*)$/.exec(t)!
  const v = raw.replace(/[-+].*$/, ''), wild = v.split('.').findIndex(x => /^[xX*]$/.test(x))
  if (wild === 0) return true
  if (wild > 0) return same(v, mc, wild)
  if (!/^\d+(\.\d+)*$/.test(v)) return true
  const c = compareNumbers(mc, v)
  return op === '>=' ? c >= 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '<' ? c < 0
    : op === '~' ? c >= 0 && same(v, mc, Math.min(2, v.split('.').length)) : op === '^' ? c >= 0 && same(v, mc, 1) : c === 0
}

/** Vrai si cette version de Minecraft convient à ce que le mod demande. Ce qu'on ne sait pas lire est accepté. */
export function accepts(wanted: string[], mc: string): boolean {
  if (!wanted.length || !/^\d+(\.\d+)*$/.test(mc)) return true
  return wanted.some(r => !isInterval(r) ? terms(r).every(t => term(t, mc)) : intervals(r).some(m => {
    if (!m) return true
    const [, open, from, comma, to, close] = m
    if (!comma) return compareNumbers(mc, from) === 0
    const a = from ? compareNumbers(mc, from) : 1, b = to ? compareNumbers(mc, to) : -1
    return (open === '[' ? a >= 0 : a > 0) && (close === ']' ? b <= 0 : b < 0)
  }))
}

/** Écriture courte des versions de Minecraft demandées, vide si le mod n'en demande aucune. */
export const describe = (wanted: string[]): string => [...new Set(wanted.flatMap(r => !isInterval(r)
  ? [terms(r).map(t => t.replace(/^[~^=]/, '').replace(/^>=(.*?)-?$/, '$1+').replace(/-$/, '')).join(' ')]
  : intervals(r).map(m => !m ? r : !m[3] ? m[2] : [m[2] && `${m[1] === '(' ? '>' : ''}${m[2]}${m[1] === '[' ? '+' : ''}`, m[4] && `${m[5] === ']' ? '≤ ' : '< '}${m[4]}`].filter(Boolean).join(' '))))].filter(t => t && t !== '*').join(', ')

export const rightLoader = (v: OwnVersion, i: Pick<Instance, 'loader' | 'mcVersion'>) => v.loaders.includes(i.loader)
  || (i.loader === 'quilt' && v.loaders.includes('fabric')) || (i.loader === 'neoforge' && i.mcVersion === '1.20.1' && v.loaders.includes('forge'))
export const fits = (v: OwnVersion, i: Pick<Instance, 'loader' | 'mcVersion'>) => rightLoader(v, i) && accepts(v.minecraft, i.mcVersion)

/** Version à proposer à la place de celle installée, s'il y en a une plus récente. */
export function newer(p: OwnProject, i: Pick<Instance, 'loader' | 'mcVersion'>, versionId?: string, number = ''): OwnVersion | undefined {
  const best = p.versions.find(v => fits(v, i))
  if (!best || best.id === versionId) return undefined
  const c = compareNumbers(best.number, number), now = p.versions.find(v => v.id === versionId)
  return c > 0 || (c === 0 && best.added >= (now?.added ?? 0)) ? best : undefined
}
