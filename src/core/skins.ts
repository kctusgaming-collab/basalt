import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Skin } from '../shared/types'
import { getJson, HttpError, lock, writeJson } from './net'

/** Minecraft n'accepte que ces deux tailles. Renvoie la hauteur. */
export function skinHeight(png: Buffer): 32 | 64 {
  const ok = png.length > 24 && png.readUInt32BE(0) === 0x89504e47 && png.toString('latin1', 12, 16) === 'IHDR'
  if (!ok) throw new Error("Ce fichier n'est pas une image PNG")
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20)
  if (w !== 64 || (h !== 64 && h !== 32)) throw new Error(`Un skin mesure 64 × 64 pixels, cette image fait ${w} × ${h}`)
  return h
}

/** Collection de skins du joueur, gardée dans les données de Basalt. */
export class Skins {
  constructor(private root: string) {}
  private index = () => join(this.root, 'skins', 'skins.json')
  path(id: string): string {
    if (!/^[0-9a-f]{12}$/.test(id)) throw new Error('Skin inconnu')
    return join(this.root, 'skins', `${id}.png`)
  }
  list = (): Promise<Skin[]> => readFile(this.index(), 'utf8').then(s => JSON.parse(s) as Skin[], () => [])
  async get(id: string): Promise<Skin> {
    const s = (await this.list()).find(s => s.id === id)
    if (!s) throw new Error('Skin inconnu')
    return s
  }
  private change = (fn: (l: Skin[]) => Skin[]) => lock(`skins:${this.root}`, async () => writeJson(this.index(), fn(await this.list())))

  async add(name: string, png: Buffer, slim: boolean, texture?: string): Promise<Skin> {
    const old = skinHeight(png) === 32
    const skin: Skin = { id: randomBytes(6).toString('hex'), name: name.trim().slice(0, 40) || 'Skin', slim: slim && !old, old: old || undefined, added: Date.now(), texture }
    await mkdir(join(this.root, 'skins'), { recursive: true })
    await writeFile(this.path(skin.id), png)
    await this.change(l => [skin, ...l])
    return skin
  }
  update = (id: string, p: { name?: string; slim?: boolean }) => this.change(l => l.map(s => s.id !== id ? s : {
    ...s, name: p.name?.trim().slice(0, 40) || s.name, slim: p.slim === undefined || s.old ? s.slim : p.slim === true,
  }))
  async remove(id: string): Promise<void> {
    await this.change(l => l.filter(s => s.id !== id))
    await rm(this.path(id), { force: true })
  }
}

/** Change le skin du compte connecté. */
export async function wearSkin(token: string, png: Buffer, slim: boolean): Promise<void> {
  const body = new FormData()
  body.set('variant', slim ? 'slim' : 'classic')
  body.set('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'skin.png')
  try { await getJson('https://api.minecraftservices.com/minecraft/profile/skins', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body }) }
  catch (e) { throw e instanceof HttpError && e.status === 429 ? new Error('Tu as changé de skin trop souvent. Attends une minute.') : e }
}
