import { compareVersions } from './mojang'
import { getJson, HttpError } from './net'

const REPO = 'kctusgaming-collab/basalt'
/** Remplacée pendant les essais automatiques par un serveur local. */
const TRIAL = process.env.BASALT_UPDATES
const FEED = TRIAL || `https://api.github.com/repos/${REPO}/releases/latest`

export interface AppUpdate { version: string; url: string; sha256: string; size: number; page: string }
interface Release { tag_name: string; html_url: string; assets: { name: string; browser_download_url: string; digest?: string | null; size: number }[] }

/** Version publiée plus récente que la nôtre, avec le fichier qui convient à cet ordinateur. */
export async function findUpdate(current: string, platform: NodeJS.Platform): Promise<AppUpdate | null> {
  let r: Release
  // Aucune version publiée : GitHub répond 404.
  try { r = await getJson<Release>(FEED) } catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e }
  const version = r.tag_name.replace(/^v/, '')
  if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, current) <= 0) return null
  const ending = platform === 'darwin' ? '-mac-universal.zip' : platform === 'win32' ? '-win-x64.exe' : null
  // Les fichiers arrivent quelques minutes après la publication : sans eux, on attend.
  const file = ending && r.assets.find(a => a.name.endsWith(ending))
  const sha256 = file && /^sha256:([0-9a-f]{64})$/.exec(file.digest ?? '')?.[1]
  if (!file || !sha256) return null
  if (!TRIAL && !file.browser_download_url.startsWith(`https://github.com/${REPO}/`)) return null
  return { version, url: file.browser_download_url, sha256, size: file.size, page: r.html_url }
}
