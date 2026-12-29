import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CommunityPage, CommunitySkin } from '../shared/types'
import { getJson, HttpError, request } from './net'
import { skinHeight } from './skins'

const GALLERY = 'https://api.mineskin.org/v2/skins'
const isTexture = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{20,64}$/.test(t)
/** Transforme un PNG en pixels de quatre octets, l'opacité en dernier. Fourni par Electron. */
export type Decode = (png: Buffer) => Buffer | null

/** Ce que disent les pixels : bras fins ou larges, et `body` faux pour une tête seule ou une image unie. */
export function readSkin(pixels: Buffer): { slim: boolean; body: boolean } {
  const alpha = (x: number, y: number) => pixels[(y * 64 + x) * 4 + 3]
  const filled = (x: number, y: number, w: number, h: number) => { let n = 0; for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (alpha(i, j)) n++; return n / (w * h) > 0.9 }
  const colors = new Set<number>()
  for (let y = 20; y < 32; y++) for (let x = 16; x < 40; x++) colors.add(pixels.readUInt32LE((y * 64 + x) * 4))
  // Bras fins : la colonne juste après le bras droit est vide dans l'image.
  return { slim: pixels.length === 64 * 64 * 4 && alpha(54, 20) === 0, body: filled(20, 20, 8, 12) && filled(44, 20, 3, 12) && filled(4, 20, 4, 12) && colors.size > 3 }
}

/** Beaucoup de noms sont écrits par des outils : on ne montre que les vrais. */
const realName = (n: unknown) => typeof n === 'string' && n.trim() && !/^(none|null|undefined|skin|unnamed|clothing-.*|mineskin-.*|skinbridge-.*|[0-9a-f-]{16,})$/i.test(n.trim()) ? n.trim().slice(0, 40) : undefined

/** Skins partagés sur MineSkin, et skins des joueurs retrouvés par leur pseudo. */
export class Community {
  constructor(private root: string, private decode: Decode) {}

  /** Image d'un skin, gardée après le premier téléchargement. */
  async texture(id: string): Promise<Buffer> {
    if (!isTexture(id)) throw new Error('Skin inconnu')
    const dir = join(this.root, 'cache', 'skins'), path = join(dir, `${id}.png`)
    const known = await readFile(path).catch(() => null)
    if (known) return known
    const url = `https://textures.minecraft.net/texture/${id}`, res = await request(url)
    if (!res.ok) throw new HttpError(res.status, url)
    const png = Buffer.from(await res.arrayBuffer())
    skinHeight(png)
    await mkdir(dir, { recursive: true })
    await writeFile(path, png)
    return png
  }

  async describe(texture: string): Promise<{ png: Buffer; slim: boolean; old?: boolean; body: boolean; look: string }> {
    const png = await this.texture(texture), pixels = this.decode(png)
    if (!pixels) throw new Error("Ce fichier n'est pas une image PNG")
    return { png, ...readSkin(pixels), old: skinHeight(png) === 32 || undefined, look: createHash('sha1').update(pixels).digest('hex').slice(0, 16) }
  }

  private async player(name: string): Promise<CommunitySkin | undefined> {
    const who = await getJson<{ id: string; name: string }>(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${name}`)
      .catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e })
    if (!who || !/^[0-9a-f]{32}$/.test(who.id)) return
    const { properties } = await getJson<{ properties: { name: string; value: string }[] }>(`https://sessionserver.mojang.com/session/minecraft/profile/${who.id}`)
    const { SKIN } = JSON.parse(Buffer.from(properties.find(p => p.name === 'textures')!.value, 'base64').toString()).textures as { SKIN?: { url: string; metadata?: { model?: string } } }
    const texture = SKIN?.url.split('/').pop()
    if (!isTexture(texture)) return
    const { old, look } = await this.describe(texture)
    return { texture, look, old, slim: SKIN?.metadata?.model === 'slim', name: who.name, player: true }
  }

  private async gallery(query: string, sort: 'popular' | 'recent', after?: string): Promise<CommunityPage> {
    const params = new URLSearchParams({ size: '32', ...(query && { filter: query }), ...(after && { after }) })
    // Le service ne sait pas chercher parmi les populaires.
    const page = await getJson<{ skins?: { name?: string | null; texture?: string }[]; pagination?: { next?: { after?: string } } }>(`${GALLERY}${!query && sort === 'popular' ? '/popular' : ''}?${params}`)
      .catch(e => { throw e instanceof HttpError && e.status === 429 ? new Error('La galerie de skins est très demandée. Réessaie dans une minute.') : e })
    const found = await Promise.all((page.skins ?? []).map(async ({ name, texture }): Promise<CommunitySkin[]> => {
      if (!isTexture(texture)) return []
      // Une image effacée ou abîmée ne doit pas vider toute la page.
      const d = await this.describe(texture).catch(() => null)
      return d?.body ? [{ texture, look: d.look, slim: d.slim, old: d.old, name: realName(name) }] : []
    }))
    const next = page.pagination?.next?.after
    return { skins: found.flat(), after: next && /^[0-9a-f]{32}$/.test(next) && next !== after ? next : undefined }
  }

  async browse({ query, sort, after, players }: { query: string; sort: 'popular' | 'recent'; after?: string; players?: boolean }): Promise<CommunityPage> {
    const q = query.trim().slice(0, 60)
    if (after && !/^[0-9a-f]{32}$/.test(after)) throw new Error('Skin inconnu')
    const [player, page] = await Promise.allSettled([players && !after && /^\w{3,16}$/.test(q) ? this.player(q) : undefined, this.gallery(q, sort, after)])
    const first = player.status === 'fulfilled' && player.value ? [player.value] : []
    if (page.status === 'rejected' && !first.length) throw page.reason
    const { skins, after: next } = page.status === 'fulfilled' ? page.value : { skins: [], after: undefined }
    const seen = new Set<string>()
    return { skins: [...first, ...skins].filter(s => !seen.has(s.look) && seen.add(s.look)), after: next }
  }
}
