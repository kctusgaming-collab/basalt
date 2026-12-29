import { join } from 'node:path'
import type { Instance, Invite } from '../shared/types'
import type { Instances } from './instances'
import { parseServer } from './launch'
import type { Modrinth } from './modrinth'
import { exists, type Progress } from './net'
import { readZip } from './zip'

const LOADERS = ['vanilla', 'fabric', 'forge', 'neoforge', 'quilt'] as const

/** Écrit une invitation : l'instance avec ses mods, et le serveur à rejoindre. Ni mondes, ni touches, ni compte. */
export async function writeInvite(o: { modrinth: Modrinth; instances: Instances; id: string; out: string; loaderVersion?: string; server?: { name: string; address: string } }): Promise<void> {
  const inst = await o.instances.get(o.id), icon = join(o.instances.path(o.id), 'icon.png')
  const card = { format: 1, name: inst.name, mcVersion: inst.mcVersion, loader: inst.loader, server: o.server && { name: o.server.name, address: o.server.address }, art: inst.art && { scene: inst.art.scene, variant: inst.art.variant }, icon: inst.icon?.startsWith('https:') ? inst.icon : undefined }
  await o.modrinth.exportPack(o.id, o.out, o.loaderVersion, [
    { name: 'invitation.json', data: Buffer.from(JSON.stringify(card)) },
    ...(inst.icon?.startsWith('basalt:') && await exists(icon) ? [{ name: 'icon.png', path: icon }] : []),
  ])
}

/** Fiche d'une invitation, ou null si le fichier n'en est pas une. */
export async function readInvite(path: string): Promise<Invite | null> {
  let raw = ''
  await readZip(path, n => n === 'invitation.json' ? b => { raw = b.toString('utf8') } : null).catch(() => {})
  if (!raw) return null
  let c
  try { c = JSON.parse(raw) } catch { throw new Error('Cette invitation est abîmée. Demande à ton ami de la refaire.') }
  if (c?.format > 1) throw new Error("Cette invitation vient d'une version plus récente de Basalt. Mets Basalt à jour.")
  const loader = LOADERS.find(l => l === c?.loader), whole = (n: unknown) => Number.isInteger(n) && Number(n) >= 0 ? Number(n) : undefined
  if (!loader || typeof c.name !== 'string' || typeof c.mcVersion !== 'string') throw new Error('Cette invitation est abîmée. Demande à ton ami de la refaire.')
  const address = typeof c.server?.address === 'string' && parseServer(c.server.address) ? String(c.server.address).trim() : undefined
  const scene = whole(c.art?.scene), variant = whole(c.art?.variant)
  return {
    name: c.name.trim().slice(0, 60) || 'Minecraft', mcVersion: c.mcVersion.slice(0, 40), loader,
    server: address ? { name: String(c.server.name ?? '').trim().slice(0, 40) || address, address } : undefined,
    art: scene !== undefined && scene < 6 || variant ? { scene: scene !== undefined && scene < 6 ? scene : undefined, variant } : undefined,
    icon: typeof c.icon === 'string' && /^https:\/\/(cdn\.modrinth\.com|media\.forgecdn\.net)\//.test(c.icon) ? c.icon : undefined,
  }
}

/** Installe l'instance d'une invitation. `icon` reçoit l'image choisie par l'ami, s'il y en a une. */
export async function acceptInvite(o: { modrinth: Modrinth; instances: Instances; path: string; card: Invite; memoryMb: number; step: (label: string) => Progress; icon?: (id: string, png: Buffer) => Promise<void> }): Promise<Instance> {
  const inst = await o.modrinth.importPack(o.path, o.memoryMb, o.step, o.card.icon)
  let png: Buffer | undefined
  await readZip(o.path, n => n === 'icon.png' ? b => { png = b } : null)
  await o.instances.update(inst.id, i => { i.name = o.card.name; if (o.card.art) i.art = o.card.art })
  if (png) await o.icon?.(inst.id, png).catch(() => {})
  return o.instances.get(inst.id)
}
