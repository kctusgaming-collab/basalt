import { Check, Plus, Search, Shirt } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fr } from '../shared/i18n'
import type { CommunitySkin, Skin } from '../shared/types'
import { Empty, type Run } from './common'
import { api } from './lib'
import { SkinPreview } from './Skin3D'

/** Les skins ont surtout des noms anglais : ces raccourcis cherchent le bon mot. */
const THEMES: [string, string][] = [['knight', fr`Chevaliers`], ['anime', fr`Anime`], ['wizard', fr`Sorciers`], ['robot', fr`Robots`], ['pirate', fr`Pirates`], ['fox', fr`Renards`], ['astronaut', fr`Astronautes`], ['santa', fr`Noël`]]

/** Galerie de MineSkin, et skin de n'importe quel joueur à partir de son pseudo. */
export function CommunitySkins({ mine, run, busy, keep, wear }: { mine: Skin[]; run: Run; busy: string; keep: (s: CommunitySkin) => void; wear: (s: CommunitySkin) => void }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'popular' | 'recent'>('popular')
  const [skins, setSkins] = useState<CommunitySkin[] | null>(null)
  const [after, setAfter] = useState<string>()
  const [failed, setFailed] = useState('')
  const [more, setMore] = useState(false)
  const turn = useRef(0)
  useEffect(() => { const t = setTimeout(() => setQuery(text.trim()), 450); return () => clearTimeout(t) }, [text])
  const load = useCallback(() => {
    const mineTurn = ++turn.current
    setSkins(null); setAfter(undefined); setFailed(''); setMore(false)
    api.browseSkins({ query, sort, players: !THEMES.some(([q]) => q === query) }).then(p => { if (mineTurn === turn.current) { setSkins(p.skins); setAfter(p.after) } }, e => { if (mineTurn === turn.current) { setSkins([]); setFailed((e as Error).message) } })
  }, [query, sort])
  useEffect(() => { load(); return () => { turn.current++ } }, [load])
  const next = async () => {
    const mineTurn = turn.current
    setMore(true)
    await run(async () => {
      const p = await api.browseSkins({ query, sort, after })
      if (mineTurn !== turn.current) return
      setSkins(l => { const seen = new Set(l!.map(s => s.look)); return [...l!, ...p.skins.filter(s => !seen.has(s.look))] })
      setAfter(p.after)
    })
    if (mineTurn === turn.current) setMore(false)
  }
  const show = (q: string) => { setText(q); setQuery(q) }
  return <>
    <div className="toolbar"><div className="search"><Search /><input type="search" autoFocus aria-label={fr`Chercher un skin`} placeholder={fr`Un style, un personnage ou le pseudo d'un joueur`} value={text} maxLength={60} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') setQuery(text.trim()) }} /></div>
      {!query && <select aria-label={fr`Trier`} value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="popular">{fr`Populaires`}</option><option value="recent">{fr`Récents`}</option></select>}</div>
    <div className="themes">{THEMES.map(([q, label]) => <button key={q} aria-pressed={query === q} onClick={() => show(query === q ? '' : q)}>{label}</button>)}</div>
    {failed ? <Empty title={fr`La galerie ne répond pas`}><p>{failed}</p><button onClick={load}>{fr`Réessayer`}</button></Empty>
      : !skins ? <p className="note" role="status">{fr`Chargement des skins…`}</p>
      : !skins.length && !after ? <Empty title={fr`Aucun skin trouvé`}><p>{fr`Essaie un mot anglais, ou vérifie le pseudo.`}</p></Empty>
      : <ul className="skins community">{skins.map(s => {
        const name = s.name ?? fr`Sans nom`, kept = mine.some(m => m.texture === s.texture)
        return <li key={s.texture} data-player={s.player || undefined}><SkinPreview src={`community/${s.texture}`} skin={{ ...s, name }} />
          <div className="row-text">{s.name && <strong className="clip">{s.name}</strong>}<small>{s.player ? fr`Skin actuel de ce joueur` : s.slim ? fr`Bras fins (Alex)` : fr`Bras larges (Steve)`}</small></div>
          <div className="actions"><button className="primary" disabled={!!busy} onClick={() => wear(s)}><Shirt />{busy === s.texture ? fr`Changement en cours…` : fr`Porter`}</button>
            <button className="icon" disabled={kept} title={kept ? fr`Dans ta collection` : fr`Ajouter à ma collection`} aria-label={kept ? fr`${name} est dans ta collection` : fr`Ajouter ${name} à ma collection`} onClick={() => keep(s)}>{kept ? <Check /> : <Plus />}</button></div></li>
      })}</ul>}
    {skins && !failed && after && <button className="more" disabled={more} onClick={next}>{more ? fr`Chargement des skins…` : fr`Voir plus de skins`}</button>}
    <p className="note">{fr`Ces skins sont partagés par des joueurs sur`}{' '}<button className="link" onClick={() => run(() => api.openExternal('https://mineskin.org'))}>MineSkin</button>. {fr`Basalt ne les choisit pas.`}</p>
  </>
}
