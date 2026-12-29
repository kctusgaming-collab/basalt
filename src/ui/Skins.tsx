import { FolderInput, Shirt, Trash2, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fr } from '../shared/i18n'
import type { CommunitySkin, Skin } from '../shared/types'
import { Dialog, Empty, Tabs, type Shared } from './common'
import { CommunitySkins } from './Community'
import { api } from './lib'

type Part = [sx: number, sy: number, w: number, h: number, x: number, y: number, flip?: boolean]

/** Morceaux du skin à dessiner, vus de face ou de dos, chacun suivi de sa seconde couche. */
function parts({ slim, old }: Pick<Skin, 'slim' | 'old'>, back: boolean): Part[] {
  const a = slim ? 3 : 4, all: Part[] = []
  const put = (sx: number, sy: number, ox: number, oy: number, w: number, h: number, x: number, y: number) => all.push([sx, sy, w, h, x, y], ...(old ? [] : [[ox, oy, w, h, x, y] as Part]))
  const head = back ? 24 : 8
  all.push([head, 8, 8, 8, 4, 0])
  put(back ? 32 : 20, 20, back ? 32 : 20, 36, 8, 12, 4, 8)
  // Le bras droit du personnage est à gauche de l'image vu de face, à droite vu de dos.
  const left = 4 - a, right = 12, arm = back ? 48 + a : 44, leg = back ? 12 : 4
  put(arm, 20, arm, 36, a, 12, back ? right : left, 8)
  put(leg, 20, leg, 36, 4, 12, back ? 8 : 4, 20)
  // Avant Minecraft 1.8, le côté gauche était le miroir du droit.
  if (old) all.push([arm, 20, a, 12, back ? left : right, 8, true], [leg, 20, 4, 12, back ? 4 : 8, 20, true])
  else {
    const l = back ? 40 + a : 36, k = back ? 28 : 20
    put(l, 52, l + 16, 52, a, 12, back ? left : right, 8)
    put(k, 52, k - 16, 52, 4, 12, back ? 4 : 8, 20)
  }
  all.push([head + 32, 8, 8, 8, 4, 0])
  return all
}

export function SkinPreview({ skin, src }: { skin: Pick<Skin, 'name' | 'slim' | 'old'>; src: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      const g = ref.current?.getContext('2d')
      if (!g) return
      g.imageSmoothingEnabled = false
      g.clearRect(0, 0, 300, 256)
      for (const back of [false, true]) for (const [sx, sy, w, h, x, y, flip] of parts(skin, back)) {
        g.save()
        g.translate((back ? 164 : 8) + x * 8 + (flip ? w * 8 : 0), y * 8)
        if (flip) g.scale(-1, 1)
        g.drawImage(img, sx, sy, w, h, 0, 0, w * 8, h * 8)
        g.restore()
      }
    }
    img.src = `basalt://app/${src}`
    return () => { img.onload = null }
  }, [src, skin.slim, skin.old])
  return <canvas ref={ref} width={300} height={256} role="img" aria-label={fr`${skin.name}, de face et de dos`} />
}

/** Collection de skins. Avec un compte connecté, le skin change en un clic ; sinon Basalt prépare le fichier. */
export function SkinsPage({ state, run, say, added }: Shared & { added: number }) {
  const [skins, setSkins] = useState<Skin[] | null>(null)
  const [tab, setTab] = useState<'mine' | 'community'>('mine')
  const [busy, setBusy] = useState('')
  const [manual, setManual] = useState<Skin | null>(null)
  const load = useCallback(() => run(async () => setSkins(await api.skins())), [run])
  useEffect(() => { void load() }, [load, added])
  const act = (fn: () => Promise<unknown>) => run(async () => { await fn(); await load() })
  const wear = async (s: Skin, key = s.id) => {
    if (!state.account) { setManual(s); return }
    setBusy(key)
    await run(async () => { await api.wearSkin(s.id); say(fr`Tu portes maintenant ${s.name}. Relance Minecraft pour le voir.`) })
    setBusy('')
  }
  const send = (s: Skin, where: 'launcher' | 'web') => run(async () => {
    const file = await api.exportSkin(s.id, where)
    setManual(null); say(fr`${file} est dans Téléchargements`)
  })
  const add = <button className="primary" onClick={() => act(() => api.addSkins())}><FolderInput />{fr`Ajouter un skin`}</button>
  const keep = (s: CommunitySkin) => act(async () => { const k = await api.keepSkin(s); say(fr`${k.name} est dans ta collection`) })
  const wearFound = (s: CommunitySkin) => run(async () => { const k = await api.keepSkin(s); await load(); await wear(k, s.texture) })
  if (!skins) return null
  return <><div className="head"><h1>{fr`Skins`}</h1>{(skins.length > 0 || tab === 'community') && add}</div>
    <Tabs value={tab} onChange={setTab} items={[['mine', fr`Ma collection`], ['community', fr`Communauté`]]} />
    {tab === 'community' ? <CommunitySkins mine={skins} run={run} busy={busy} keep={keep} wear={wearFound} /> : !skins.length ? <Empty title={fr`Aucun skin`}><p>{fr`Ajoute des images de skin au format PNG, ou dépose-les dans cette fenêtre.`}</p><div className="actions">{add}<button onClick={() => setTab('community')}><Users />{fr`Voir ceux de la communauté`}</button></div></Empty>
      : <ul className="skins">{skins.map(s => <li key={s.id}>
        <SkinPreview skin={s} src={`skin/${s.id}`} />
        <input aria-label={fr`Nom`} defaultValue={s.name} maxLength={40} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={e => { const name = e.target.value.trim(); if (!name) e.target.value = s.name; else if (name !== s.name) void act(() => api.updateSkin(s.id, { name })) }} />
        <select aria-label={fr`Bras`} value={s.slim ? 'slim' : 'classic'} disabled={s.old} onChange={e => { const slim = e.target.value === 'slim'; void act(() => api.updateSkin(s.id, { slim })) }}><option value="classic">{fr`Bras larges (Steve)`}</option><option value="slim">{fr`Bras fins (Alex)`}</option></select>
        <div className="actions"><button className="primary" disabled={!!busy} onClick={() => wear(s)}><Shirt />{busy === s.id ? fr`Changement en cours…` : fr`Porter`}</button>
          <button className="icon" aria-label={fr`Supprimer ${s.name}`} title={fr`Supprimer`} onClick={() => act(() => api.removeSkin(s.id))}><Trash2 /></button></div></li>)}</ul>}
    {manual && <Dialog title={fr`Porter ${manual.name}`} close={() => setManual(null)}>
      <p>{fr`Seul ton compte Minecraft peut changer ton skin. Basalt enregistre l'image dans Téléchargements, et tu la choisis au bon endroit :`}</p>
      <ul className="off-list"><li>{fr`Dans le launcher officiel : onglet Skins, nouveau skin, puis choisis l'image.`}</li><li>{fr`Sur minecraft.net : ton profil, puis changer de skin.`}</li><li>{manual.slim ? fr`Choisis le modèle à bras fins.` : fr`Choisis le modèle à bras larges.`}</li></ul>
      <div className="actions end"><button onClick={() => send(manual, 'web')}>{fr`Ouvrir minecraft.net`}</button><button className="primary" onClick={() => send(manual, 'launcher')}>{fr`Ouvrir le launcher officiel`}</button></div></Dialog>}
  </>
}
