import { FolderInput, Shirt, Trash2, Users } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { CommunitySkin, Skin } from '../shared/types'
import { Dialog, Empty, Tabs, type Shared } from './common'
import { CommunitySkins } from './Community'
import { api } from './lib'
import { SkinPreview } from './Skin3D'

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
    {(tab === 'community' || skins.length > 0) && <p className="note">{fr`Fais glisser un personnage pour le tourner. Double-clique pour le remettre en place.`}</p>}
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
