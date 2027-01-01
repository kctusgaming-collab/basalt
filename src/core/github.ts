import { compareNumbers } from '../shared/ranges'
import { getJson, HttpError, type Download } from './net'

const API = 'https://api.github.com'
/** Fichier d'un mod dans un dépôt. `key` change dès que son contenu change. */
export interface RemoteJar { key: string; name: string; size: number; url: string; accept?: string; sha256?: string; date?: number }

/** « nom/dépôt » à partir d'une adresse GitHub ou du nom seul. */
export function parseRepo(raw: string): string | null {
  const m = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)?([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:[/?#].*)?$/i.exec(raw.trim())
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null
}

const auth = (token: string): Record<string, string> => token ? { Authorization: `Bearer ${token}` } : {}
async function ask<T>(path: string, token: string, repo = ''): Promise<T> {
  try { return await getJson<T>(`${API}/${path}`, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', ...auth(token) } }) } catch (e) {
    const status = e instanceof HttpError ? e.status : 0
    if (status === 401) throw new Error("Ta clé GitHub n'est plus valable. Crée-en une nouvelle.")
    if (status === 403 || status === 429) throw new Error("GitHub demande de patienter, ou refuse l'accès. Réessaie un peu plus tard.")
    if (status === 404) {
      if (token) throw new Error(`${repo} est introuvable. Vérifie son nom, et que ta clé GitHub a le droit de le lire.`)
      throw new Error(`${repo} est introuvable ou privé. Pour un dépôt privé, ajoute ta clé GitHub.`)
    }
    throw e
  }
}

/** Refuse une clé que GitHub ne reconnaît pas. */
export const checkToken = (token: string): Promise<unknown> => ask('rate_limit', token)

const isMod = (path: string) => /\.jar$/i.test(path) && !/-(sources|javadoc|dev|dev-shadow)\.jar$/i.test(path) && !/(^|\/)(gradle|libs?|test|tests|node_modules)\//i.test(path.replace(/(^|\/)build\/libs\//i, '$1')) && !/gradle-wrapper\.jar$/i.test(path)

/** Les .jar d'un dépôt, du plus récent au plus ancien : ceux des versions publiées, sinon ceux rangés dans ses dossiers. */
export async function findJars(repo: string, token = ''): Promise<RemoteJar[]> {
  const releases = await ask<{ draft: boolean; assets: { id: number; name: string; size: number; url: string; browser_download_url: string; digest?: string; updated_at: string }[] }[]>(`repos/${repo}/releases?per_page=30`, token, repo)
  const out: RemoteJar[] = releases.filter(r => !r.draft).flatMap(r => r.assets).filter(a => isMod(a.name)).map(a => ({
    key: `a${a.id}`, name: a.name, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1], date: Date.parse(a.updated_at) || undefined,
    // Seule cette adresse accepte la clé, indispensable pour un dépôt privé.
    ...(token ? { url: `${API}/repos/${repo}/releases/assets/${a.id}`, accept: 'application/octet-stream' } : { url: a.browser_download_url }),
  }))
  if (out.length) return out.sort((a, b) => b.date! - a.date!)
  const tree = await ask<{ tree: { path: string; type: string; sha: string; size?: number }[] }>(`repos/${repo}/git/trees/HEAD?recursive=1`, token, repo).catch(e => { if (/ 409$/.test((e as Error).message)) return { tree: [] }; throw e })
  const number = (n: string) => /\d+(?:\.\d+)+[\w.+-]*(?=\.jar$)/i.exec(n)?.[0] ?? '0'
  const files = tree.tree.filter(f => f.type === 'blob' && isMod(f.path)).map(f => ({ key: f.sha, name: f.path.split('/').pop()!, size: f.size ?? 0, url: `${API}/repos/${repo}/git/blobs/${f.sha}`, accept: 'application/vnd.github.raw+json' }))
  return [...new Map(files.map(f => [f.key, f])).values()].sort((a, b) => compareNumbers(number(b.name), number(a.name)))
}

/** La clé ne part que vers GitHub. */
export const jarDownload = (j: RemoteJar, path: string, token = ''): Download => ({ url: j.url, path, sha256: j.sha256, size: j.size || undefined, headers: { ...(j.accept && { Accept: j.accept }), ...(j.url.startsWith(`${API}/`) ? auth(token) : {}) } })
