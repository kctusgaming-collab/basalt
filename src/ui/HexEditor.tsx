import { Dices, ImagePlus, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Art, ArtPatch, Instance } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { Dialog, loaderName, type Shared } from './common'
import { api } from './lib'

const SCENES = [fr`Aube`, fr`Jour`, fr`Nuit`, fr`Neige`, fr`Lave`, fr`Crépuscule`]
const BORDERS: [string, string][] = [['#ffffff', fr`Blanc`], ['#f0cd45', fr`Soufre`], ['#a9cf6b', fr`Lichen`], ['#62c9d1', fr`Lagon`], ['#c0aaf5', fr`Lilas`], ['#e5484d', fr`Rouge`]]

/** Contenu d'un hexagone d'Orgues, le même dans le menu et dans l'aperçu. */
export function HexFace({ inst: i, live, border = i.art?.border }: { inst: Instance; live?: boolean; border?: string }) {
  return <>{border && <i className="ring" style={{ background: border }} />}
    <span className="face" data-ring={!!border || undefined} data-bare={i.art?.nameless || undefined}><Landscape seed={i.id} art={i.art} />{i.icon && <Emblem inst={i} size={44} />}</span>
    {!i.art?.nameless && <span className="label"><strong>{i.name}</strong><small>{live ? fr`En cours` : `${loaderName(i)} ${i.mcVersion}`}</small></span>}</>
}

/** Fenêtre du clic droit : décor, image, contour, icône et nom d'un hexagone. */
export function HexEditor({ inst: i, state, run, close }: { inst: Instance; close: () => void } & Pick<Shared, 'state' | 'run'>) {
  const art: Art = i.art ?? {}
  const save = (p: ArtPatch | null) => run(() => api.styleInstance(i.id, p))
  // Le nuancier envoie une couleur à chaque mouvement : on montre tout de suite, on enregistre à l'arrêt.
  const [mixing, setMixing] = useState<string>()
  const latest = useRef(save)
  latest.current = save
  useEffect(() => {
    if (!mixing) return
    let sent = false
    const send = () => { if (!sent) { sent = true; void latest.current({ border: mixing }) } }
    const t = setTimeout(send, 250)
    return () => { clearTimeout(t); if (closing.current) send() }
  }, [mixing])
  const closing = useRef(false)
  const border = mixing ?? art.border, custom = !!border && !BORDERS.some(([c]) => c === border)
  const paint = (c: string | null) => { setMixing(undefined); void save({ border: c }) }
  return <Dialog title={fr`Personnaliser ${i.name}`} close={() => { closing.current = true; close() }}>
    <div className="hex-editor">
      <div className="hex-preview"><div className="hex"><HexFace inst={i} live={state.running.includes(i.id)} border={border} /></div></div>
      <section><h3>{fr`Décor`}</h3>
        <div className="hex-scenes">
          <button aria-pressed={!art.image && art.scene === undefined && !art.variant} onClick={() => save({ scene: null, variant: null })}><span><Landscape seed={i.id} /></span>{fr`D'origine`}</button>
          {SCENES.map((name, scene) => <button key={name} aria-pressed={!art.image && art.scene === scene} onClick={() => save({ scene })}><span><Landscape seed={i.id} art={{ scene, variant: art.variant }} /></span>{name}</button>)}
        </div>
        <div className="actions"><button onClick={() => save({ variant: 1 + Math.floor(Math.random() * 1e9) })}><Dices />{fr`Autre paysage`}</button>
          <button aria-pressed={!!art.image} onClick={() => run(() => api.chooseArt(i.id))}><ImagePlus />{art.image ? fr`Changer l'image` : fr`Mettre une image`}</button></div></section>
      <section><h3>{fr`Contour`}</h3>
        <div className="hex-borders"><button className="none" aria-pressed={!border} onClick={() => paint(null)}>{fr`Aucun`}</button>
          {BORDERS.map(([c, name]) => <button key={c} aria-label={name} title={name} aria-pressed={border === c} style={{ background: c }} onClick={() => paint(c)} />)}
          <label title={fr`Autre couleur`} data-on={custom || undefined} style={custom ? { background: border } : undefined}><input type="color" aria-label={fr`Autre couleur`} value={border ?? '#ff9470'} onChange={e => setMixing(e.target.value)} /></label></div></section>
      <section><h3>{fr`Icône et nom`}</h3>
        <label className="check"><input type="checkbox" className="switch" checked={!art.nameless} onChange={e => save({ nameless: !e.target.checked })} />{fr`Afficher le nom`}</label>
        <div className="actions"><button onClick={() => run(() => api.chooseIcon(i.id))}><ImagePlus />{fr`Choisir une icône`}</button>
          {i.icon && <button onClick={() => run(() => api.clearIcon(i.id))}><Undo2 />{fr`Retirer l'icône`}</button>}</div></section>
      <div className="actions end">{i.art && <button onClick={() => { setMixing(undefined); void save(null) }}><Undo2 />{fr`Tout remettre comme avant`}</button>}<button className="primary" onClick={e => e.currentTarget.closest('dialog')!.close()}>{fr`Terminé`}</button></div>
    </div>
  </Dialog>
}
