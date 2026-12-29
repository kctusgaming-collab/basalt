import { en } from './en'

/** Langue affichée. Le français est la langue d'origine : ses textes servent de clés. */
export let lang: 'fr' | 'en' = 'fr'
export const setLang = (l: string) => { lang = l.toLowerCase().startsWith('fr') ? 'fr' : 'en' }
// L'interface est rechargée quand la langue change, et la reçoit dans son adresse.
const page = (globalThis as { location?: { search?: string } }).location
if (page?.search) setLang(new URLSearchParams(page.search).get('lang') ?? 'fr')

const fill = (s: string, v: unknown[]) => { let i = 0; return s.replace(/\{(\d?)\}/g, (_, n: string) => String(v[n ? Number(n) : i++])) }

/** fr`Ouvrir ${nom}` cherche la traduction de « Ouvrir {} ». Dans celle-ci, {0} et {1} permettent de changer l'ordre. */
export function fr(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.join('{}')
  return fill(lang === 'en' ? en[key] ?? key : key, values)
}

let patterns: [RegExp, string][] | undefined
/** Traduit un message venu du moteur, qui parle toujours français. */
export function tr(text: string): string {
  if (lang === 'fr' || !text) return text
  if (en[text]) return en[text]
  patterns ??= Object.entries(en).filter(([k]) => k.includes('{}') && k.replace(/\{\}/g, '').replace(/[^\p{L}]/gu, '').length > 3)
    .sort(([a], [b]) => b.length - a.length)
    .map(([k, v]) => [new RegExp(`^${k.split('{}').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]+?)')}$`, 'u'), v])
  for (const [re, v] of patterns) { const m = re.exec(text); if (m) return fill(v, m.slice(1)) }
  return text
}
