import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Loader, ModrinthPage, ModSide, PageOrder, PublishInfo, PublishOrder } from '../shared/types'
import { getJson, HttpError, request } from './net'

/** Seule adresse à qui la clé du joueur est donnée. */
const API = 'https://api.modrinth.com/v2'

interface MPage { id: string; slug: string; title: string; icon_url?: string | null; status: string; project_type: string }
interface MVersion { version_number: string; loaders: string[]; game_versions: string[]; files: { hashes: { sha1: string } }[] }

/** Traduit les refus de Modrinth. */
function explain(e: unknown): unknown {
  if (!(e instanceof HttpError)) return e
  if (e.status === 401) return new Error("Modrinth refuse ta clé. Elle est peut-être expirée, ou il lui manque une permission : crée-en une nouvelle.")
  if (e.status === 429) return new Error('Modrinth demande de patienter. Réessaie dans une minute.')
  let why = ''
  try { why = String(JSON.parse(e.body).description ?? '') } catch { /* pas une réponse de Modrinth */ }
  if (/slug/i.test(why)) return new Error('Cette adresse est déjà prise sur Modrinth. Choisis-en une autre.')
  return why ? new Error(`Modrinth a refusé : ${why.slice(0, 300)}`) : e
}
async function ask<T>(key: string, path: string): Promise<T> {
  if (!key) throw new Error("Ajoute d'abord ta clé Modrinth")
  try { return await getJson<T>(`${API}/${path}`, { cache: 'no-store', redirect: 'error', headers: { Authorization: key } }) } catch (e) { throw explain(e) }
}

/** Envoie une fiche, puis un fichier. Jamais renvoyé tout seul : un doute ne doit pas publier deux fois. */
async function send<T>(key: string, path: string, data: object, file?: { field: string; name: string; type: string; data: Buffer }): Promise<T> {
  if (!key) throw new Error("Ajoute d'abord ta clé Modrinth")
  const form = new FormData()
  // Modrinth veut la fiche avant le fichier.
  form.append('data', JSON.stringify(data))
  if (file) form.append(file.field, new Blob([new Uint8Array(file.data)], { type: file.type }), file.name)
  const ready = new Response(form), body = new Uint8Array(await ready.arrayBuffer())
  try {
    const r = await request(`${API}/${path}`, { method: 'POST', redirect: 'error', body, headers: { Authorization: key, 'Content-Type': ready.headers.get('content-type')! }, signal: AbortSignal.timeout(10 * 60_000) })
    if (!r.ok) throw new HttpError(r.status, r.url || API, await r.text())
    return await r.json() as T
  } catch (e) { throw explain(e) }
}

const me = (key: string) => ask<{ id: string; username: string }>(key, 'user')
/** Refuse une clé que Modrinth ne reconnaît pas. */
export async function checkModrinthKey(key: string): Promise<void> {
  if (!/^mrp_\w+$/.test(key)) throw new Error('Une clé Modrinth commence par « mrp_ ». Copie-la en entier.')
  await me(key)
}

const card = (p: MPage): ModrinthPage => ({ id: p.id, slug: p.slug, title: p.title, icon: p.icon_url || undefined, status: p.status })
export async function publishInfo(key: string): Promise<PublishInfo> {
  const { id, username } = await me(key)
  const [pages, games] = await Promise.all([ask<MPage[]>(key, `user/${encodeURIComponent(id)}/projects`), getJson<{ version: string; version_type: string; date: string }[]>(`${API}/tag/game_version`)])
  return {
    name: username, pages: pages.filter(p => p.project_type === 'mod').map(card).sort((a, b) => a.title.localeCompare(b.title)),
    releases: games.filter(g => g.version_type === 'release').sort((a, b) => b.date.localeCompare(a.date)).map(g => g.version),
  }
}

/** Crée une page de mod, en brouillon : Modrinth la montre à tous après l'avoir acceptée. */
export async function createPage(key: string, o: PageOrder, icon?: Buffer): Promise<ModrinthPage> {
  const title = o.title.trim(), slug = o.slug.trim(), summary = o.summary.trim()
  if (title.length < 3 || title.length > 64) throw new Error('Le nom doit faire entre 3 et 64 caractères')
  if (!/^[\w.-]{3,64}$/.test(slug)) throw new Error("L'adresse doit faire au moins 3 caractères : des lettres sans accent, des chiffres et des tirets")
  if (!summary) throw new Error('Écris une phrase qui présente ton mod')
  const both = o.side === 'both'
  return card(await send<MPage>(key, 'project', {
    project_type: 'mod', title, slug, description: summary.slice(0, 255), body: o.body.trim().slice(0, 65536), categories: o.categories.slice(0, 3), license_id: o.license,
    client_side: both || o.side === 'client' ? 'required' : 'unsupported', server_side: both || o.side === 'server' ? 'required' : 'unsupported',
    initial_versions: [], is_draft: true,
  // Modrinth refuse les icônes de plus de 256 Ko.
  }, icon && icon.length <= 262_144 ? { field: 'icon', name: 'icon.png', type: 'image/png', data: icon } : undefined))
}

/** Modrinth limite les caractères et la longueur d'un numéro de version. */
export const modrinthNumber = (n: string) => n.replace(/[^a-zA-Z0-9!@$()`.+,_"-]+/g, '-').slice(0, 32) || '1.0.0'

/** Envoie un .jar comme nouvelle version d'une page du joueur. */
export async function publishVersion(key: string, o: Omit<PublishOrder, 'versionId'> & { jar: string; file: string; title: string; number: string; loaders: Loader[]; needs: string[]; side?: ModSide }): Promise<{ page: ModrinthPage; url: string }> {
  if (!/^\w+$/.test(o.page)) throw new Error('Choisis la page de ton mod')
  if (!o.minecraft.length) throw new Error('Choisis au moins une version de Minecraft')
  const [page, there, data] = await Promise.all([ask<MPage>(key, `project/${o.page}`), ask<MVersion[]>(key, `project/${o.page}/version`), readFile(o.jar)])
  const number = modrinthNumber(o.number), sha1 = createHash('sha1').update(data).digest('hex')
  if (there.some(v => v.files.some(f => f.hashes.sha1 === sha1))) throw new Error(`Ce fichier est déjà sur la page de ${page.title}`)
  if (there.some(v => v.version_number === number && v.loaders.some(l => o.loaders.includes(l as Loader)) && v.game_versions.some(g => o.minecraft.includes(g)))) throw new Error(`La version ${number} est déjà sur la page de ${page.title}. Change le numéro dans ton mod, puis ajoute le nouveau fichier.`)
  const made = await send<{ id: string }>(key, 'version', {
    project_id: page.id, name: `${o.title.slice(0, 63 - number.length)} ${number}`, version_number: number, changelog: o.changelog.slice(0, 65536), version_type: o.channel,
    loaders: o.loaders, game_versions: o.minecraft, featured: false, dependencies: o.needs.map(project_id => ({ project_id, dependency_type: 'required' })), file_parts: ['mod'], primary_file: 'mod',
    // Dès la deuxième version, Modrinth reprend ce que le joueur a choisi sur sa page.
    ...(!there.length && o.side ? { environment: o.side === 'client' ? 'client_only' : o.side === 'server' ? 'server_only' : 'client_and_server' } : {}),
  }, { field: 'mod', name: o.file, type: 'application/java-archive', data })
  return { page: card(page), url: `https://modrinth.com/mod/${page.slug}/version/${made.id}` }
}
