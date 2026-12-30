import { FolderOpen, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fr, tr } from '../shared/i18n'
import type { ForeignInstance } from '../shared/types'
import { Dialog, loaderName, type Shared } from './common'
import { ago, api } from './lib'

export const ImportDialog = (p: Shared & { close: () => void }) => <Dialog title={fr`Importer depuis un autre launcher`} close={p.close}><ImportForm {...p} /></Dialog>

/** Choix des instances à copier depuis les autres launchers. */
export function ImportForm({ go, run, say, close }: Shared & { close: () => void }) {
  const [list, setList] = useState<ForeignInstance[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  useEffect(() => { api.findForeign().then(setList, e => { setList([]); setError((e as Error).message) }) }, [])
  const toggle = (key: string) => setPicked(p => { const n = new Set(p); if (!n.delete(key)) n.add(key); return n })
  const browse = async () => {
    setError('')
    try {
      const more = await api.findForeignIn()
      setList(l => [...more, ...(l ?? []).filter(i => !more.some(m => m.key === i.key))])
      const usable = more.filter(i => !i.problem)
      if (usable.length === 1) setPicked(p => new Set(p).add(usable[0].key))
    } catch (e) { setError((e as Error).message) }
  }
  const start = () => {
    const chosen = (list ?? []).filter(i => picked.has(i.key))
    close()
    void run(async () => {
      let last, failed: Error | undefined, count = 0
      // L'une après l'autre : le disque irait moins vite avec tout à la fois.
      for (const i of chosen) try { last = await api.importForeign(i.key); count++ } catch (e) { failed = new Error(`${i.name} : ${(e as Error).message}`) }
      if (last) go(count === 1 ? { page: 'instance', id: last.id } : { page: 'library' })
      if (failed) throw failed
      say(count === 1 ? fr`${last!.name} est importée` : fr`${count} instances importées`)
    })
  }
  const launchers = [...new Set(list?.map(i => i.launcher))]
  return <>
    <p className="note">{fr`Basalt copie les mods, les mondes et les réglages. Tes instances d'origine ne changent pas.`}</p>
    {list === null ? <div className="looking"><LoaderCircle className="spin" />{fr`Recherche des launchers…`}</div>
      : list.length ? <div className="foreign">{launchers.map(l => <fieldset key={l}><legend>{tr(l)}</legend>
        {list.filter(i => i.launcher === l).map(i => <label key={i.key} className={i.problem ? 'check off' : 'check'}>
          <input type="checkbox" disabled={!!i.problem} checked={picked.has(i.key)} onChange={() => toggle(i.key)} />
          <span className="row-text"><strong className="clip">{i.name}</strong><small className="clip">{(i.problem && tr(i.problem)) ?? `${i.mcVersion} · ${loaderName(i)}${i.lastPlayed ? fr` · joué ${ago(i.lastPlayed)}` : ''}`}</small></span>
        </label>)}</fieldset>)}</div>
      : <div className="looking">{fr`Aucune instance trouvée aux emplacements habituels.`}</div>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions end"><button onClick={browse}><FolderOpen />{fr`Choisir un dossier`}</button>
      <button className="primary" disabled={!picked.size} onClick={start}>{picked.size > 1 ? fr`Importer ${picked.size} instances` : fr`Importer`}</button></div>
  </>
}
