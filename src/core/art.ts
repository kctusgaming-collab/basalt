import type { Art, ArtPatch } from '../shared/types'

export const SCENES = 6
/** Applique un changement d'apparence. `null` remet la valeur d'origine ; choisir un décor retire l'image. */
export function mergeArt(now: Art | undefined, p: ArtPatch | null): Art | undefined {
  if (!p) return undefined
  const art: Art = { ...now }
  if (p.scene !== undefined) { art.scene = Number.isInteger(p.scene) && p.scene! >= 0 && p.scene! < SCENES ? p.scene! : undefined; art.image = undefined }
  if (p.variant !== undefined) { art.variant = Number.isSafeInteger(p.variant) && p.variant! > 0 ? p.variant! : undefined; art.image = undefined }
  if (p.border !== undefined) art.border = typeof p.border === 'string' && /^#[0-9a-f]{6}$/i.test(p.border) ? p.border.toLowerCase() : undefined
  if (p.nameless !== undefined) art.nameless = p.nameless === true || undefined
  return Object.values(art).some(v => v !== undefined) ? art : undefined
}
