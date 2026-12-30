import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Follow, FollowNext, Instance, LiveItem } from '../shared/types'
import { FOLDERS, Instances } from './instances'
import { readInvite, writeInvite } from './invite'
import { Modrinth } from './modrinth'
import { exists, HttpError, request, type Progress } from './net'
import { applyPack, recordPack } from './packs'

/** Au-delà, ce n'est plus une liste de mods. */
const MAX = 300 * 1024 ** 2

/** Ce que contient une instance partagée, pour montrer ensuite ce qui a changé. */
export const liveItems = (i: Instance): LiveItem[] => i.content.filter(c => c.enabled).map(c => ({ file: `${FOLDERS[c.kind]}/${c.file}`, title: c.title, project: c.projectId, version: c.versionId }))

/** Change dès que la version, le loader ou un mod change. */
export const liveMark = (i: Instance): string => createHash('sha1').update(JSON.stringify([i.mcVersion, i.loader, i.loaderVersion ?? '', liveItems(i).map(x => `${x.file} ${x.version ?? ''}`).sort()])).digest('hex')

/** Différences entre deux versions d'une instance partagée, par titres. */
export function liveDiff(before: LiveItem[], after: LiveItem[]): Pick<FollowNext, 'added' | 'removed' | 'changed'> {
  const key = (x: LiveItem) => x.project ?? x.file, old = new Map(before.map(x => [key(x), x])), now = new Set(after.map(key))
  return {
    added: after.filter(x => !old.has(key(x))).map(x => x.title),
    removed: before.filter(x => !now.has(key(x))).map(x => x.title),
    changed: after.filter(x => { const o = old.get(key(x)); return o && (o.file !== x.file || o.version !== x.version) }).map(x => x.title),
  }
}

/** Transforme un lien de partage en lien qui donne le fichier. Null si le lien n'est pas acceptable. */
export function directLink(raw: string): string | null {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  // Le lien vient parfois d'un fichier reçu : il ne doit mener qu'à un vrai site.
  if (u.protocol !== 'https:' || u.username || u.port || !/\.[a-z]{2,}$/i.test(u.hostname) || /\.(local|lan|home|internal|localhost)$/i.test(u.hostname)) return null
  if (/(^|\.)dropbox\.com$/.test(u.hostname)) { u.searchParams.set('dl', '1'); return u.href }
  if (/^(drive|docs)\.google\.com$/.test(u.hostname)) {
    const id = /\/file\/d\/([\w-]+)/.exec(u.pathname)?.[1] ?? u.searchParams.get('id')
    return id && /^[\w-]+$/.test(id) ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : null
  }
  return u.href
}

/** Télécharge le fichier partagé. Faux s'il n'a pas changé depuis `etag`. */
export async function fetchLive(link: string, out: string, etag?: string): Promise<{ etag?: string } | false> {
  const url = directLink(link)
  if (!url) throw new Error("Ce lien n'est pas valable. Il doit commencer par https://")
  const res = await request(url, { signal: AbortSignal.timeout(5 * 60_000), cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : undefined })
  if (res.status === 304) return false
  if (!res.ok || !res.body) throw new HttpError(res.status, url)
  let size = 0
  await mkdir(dirname(out), { recursive: true })
  await pipeline(Readable.fromWeb(res.body as any), new Transform({ transform(c, _e, cb) { size += c.length; cb(size > MAX ? new Error('Le fichier partagé est trop gros') : null, c) } }), createWriteStream(out))
  return { etag: res.headers.get('etag') ?? undefined }
}

/** Écrit l'instance dans le fichier partagé. Il est remplacé sur place : Drive et Dropbox gardent ainsi le même lien. */
export async function publishLive(o: { root: string; modrinth: Modrinth; instances: Instances; id: string; loaderVersion?: string }): Promise<void> {
  const inst = await o.instances.get(o.id), share = inst.share
  if (!share) throw new Error("Cette instance n'est pas partagée")
  if (!await exists(dirname(share.file))) throw new Error(`Le dossier ${dirname(share.file)} est introuvable`)
  const mark = liveMark(inst), at = Math.max(Date.now(), (share.at ?? 0) + 1), tmp = join(o.root, 'tmp', `${randomUUID()}.basalt`)
  try {
    await writeInvite({ ...o, out: tmp, server: share.server, live: { id: share.id, rev: at, link: share.link, items: liveItems(inst) } })
    await copyFile(tmp, share.file)
  } finally { await rm(tmp, { force: true }) }
  await o.instances.update(o.id, i => { if (i.share) Object.assign(i.share, { mark, at, problem: undefined }) })
}

export const nextFile = (instances: Instances, id: string) => join(instances.path(id), 'next.basalt')

/** Garde de côté une version plus récente de l'instance suivie. Renvoie ce qu'elle change, ou null si ce n'en est pas une. */
export async function stageLive(instances: Instances, id: string, path: string): Promise<FollowNext | null> {
  const card = await readInvite(path), { follow } = await instances.get(id)
  if (!card?.live || !follow) return null
  if (card.live.id !== follow.id) throw new Error("Ce fichier n'est pas celui de cette instance")
  if (card.live.rev <= Math.max(follow.rev, follow.next?.rev ?? 0)) return null
  const next: FollowNext = { rev: card.live.rev, mcVersion: card.mcVersion, loader: card.loader, ...liveDiff(follow.items, card.live.items) }
  await copyFile(path, nextFile(instances, id))
  await instances.update(id, i => { if (i.follow) i.follow.next = next })
  return next
}

/** Applique la version mise de côté. Ce que le joueur a ajouté ou retiré chez lui reste comme il l'a laissé. */
export async function applyLive(o: { root: string; instances: Instances; id: string; step: (label: string) => Progress; ready: () => Promise<unknown> }): Promise<void> {
  const inst = await o.instances.get(o.id), file = nextFile(o.instances, o.id), card = await exists(file) ? await readInvite(file) : null
  if (!inst.follow || !card?.live) throw new Error("Il n'y a rien de nouveau pour cette instance")
  const side = join(o.root, 'tmp', randomUUID()), fresh = new Instances(side), m = new Modrinth(o.root, fresh), { live } = card
  try {
    const next = await m.importPack(file, inst.memoryMb, o.step)
    await recordPack(fresh, next.id)
    await o.ready()
    o.step('Mise en place')(0, 1)
    await applyPack(o.instances, o.id, fresh, next.id)
    await o.instances.update(o.id, i => { if (i.follow) i.follow = { ...i.follow, rev: live.rev, items: live.items, link: live.link ?? i.follow.link, next: undefined } })
    await rm(file, { force: true })
  } finally { await rm(side, { recursive: true, force: true, maxRetries: 3 }) }
}

/** Point de départ d'une instance suivie. */
export const startFollow = (live: { id: string; rev: number; link?: string; items: LiveItem[] }, file: string): Follow => ({ id: live.id, rev: live.rev, link: live.link, items: live.items, file })
