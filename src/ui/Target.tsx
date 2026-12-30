import { ArrowLeftRight, Layers } from 'lucide-react'
import { useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, ProjectKind } from '../shared/types'
import { Emblem, Landscape } from './Columns'
import { Dialog, loaderName } from './common'

const line = (i: Instance) => `Minecraft ${i.mcVersion} · ${loaderName(i)}`

/** Liste d'instances où en choisir une. */
export function PickInstance({ title, list, current, pick, close }: { title: string; list: [string, Instance[]][]; current?: string; pick: (i: Instance) => void; close: () => void }) {
  return <Dialog title={title} close={close}><div className="pick-list">{list.filter(([, l]) => l.length).map(([name, l]) => <section key={name}>{name && <h3>{name}</h3>}
    {l.map(i => <button key={i.id} aria-pressed={i.id === current} onClick={e => { pick(i); e.currentTarget.closest('dialog')!.close() }}><Emblem inst={i} size={44} /><span className="row-text"><strong className="clip">{i.name}</strong><small className="clip">{line(i)}</small></span></button>)}</section>)}</div></Dialog>
}

/** Dit en grand où iront les ajouts, et permet d'en changer. */
export function Target({ kind, inst, instances, hosts, choose }: { kind: ProjectKind; inst?: Instance; instances: Instance[]; hosts: Instance[]; choose: (id: string) => void }) {
  const [picking, setPicking] = useState(false)
  if (kind === 'modpack') return <div className="target plain"><Layers /><span><strong>{fr`Un modpack crée sa propre instance`}</strong><small>{fr`Tes autres instances ne changent pas.`}</small></span></div>
  if (!inst) return <div className="target plain"><Layers /><span><strong>{fr`Aucune instance pour l'instant`}</strong><small>{fr`Crée d'abord une instance : tes mods iront dedans.`}</small></span></div>
  const others = [...instances, ...hosts].filter(i => i.id !== inst.id)
  return <div className="target" role="group" aria-label={fr`Installer dans`}><Landscape wide seed={inst.id} art={inst.art} />
    <Emblem inst={inst} size={56} />
    <div className="target-name"><small>{inst.host ? fr`Tes ajouts iront sur ton serveur` : fr`Tes ajouts iront dans`}</small><strong className="clip">{inst.name}</strong>
      <span>{kind === 'mod' && inst.loader === 'vanilla' ? fr`Cette instance est sans mods : choisis-en une autre.` : line(inst)}</span></div>
    {others.length > 0 && <div className="target-others">{others.slice(0, 2).map(i => <button key={i.id} title={fr`Installer dans ${i.name}`} onClick={() => choose(i.id)}><Emblem inst={i} size={26} /><span className="clip">{i.name}</span></button>)}
      <button className="target-all" onClick={() => setPicking(true)}><ArrowLeftRight />{fr`Changer`}</button></div>}
    {picking && <PickInstance title={fr`Où installer ?`} list={[[hosts.length ? fr`Mes instances` : '', instances], [fr`Tes serveurs`, hosts]]} current={inst.id} pick={i => choose(i.id)} close={() => setPicking(false)} />}
  </div>
}
