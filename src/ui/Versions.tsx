import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fr } from '../shared/i18n'
import type { Instance, ProjectKind, ProjectVersion } from '../shared/types'
import { Dialog, loaderName } from './common'
import { ago, api } from './lib'

/** Choix d'une version précise d'un projet, parmi celles qui conviennent à l'instance. */
export function VersionDialog({ id, title, kind, inst, close, install }: { id: string; title: string; kind: ProjectKind; inst?: Instance; close: () => void; install: (versionId: string) => void }) {
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null)
  const [error, setError] = useState('')
  const mc = kind === 'modpack' ? undefined : inst?.mcVersion, loader = inst?.loader
  useEffect(() => { api.projectVersions(id, kind, mc, loader).then(setVersions, e => setError((e as Error).message)) }, [id, kind, mc, loader])
  const best = versions?.find(v => v.type === 'release') ?? versions?.[0]
  return <Dialog title={fr`Version de ${title}`} close={close}>
    {mc && <p>{fr`Voici les versions pour Minecraft ${mc}${kind === 'mod' && inst ? fr` avec ${loaderName(inst)}` : ''}.`}</p>}
    {error ? <p className="error" role="alert">{error}</p> : !versions ? <p>{fr`Chargement…`}</p> : !versions.length ? <p>{fr`Aucune version compatible`}</p>
      : <ul className="rows compact versions">{versions.map(v => <li key={v.id}><div className="row-main"><span className="row-text"><strong className="clip">{v.number}{v.type !== 'release' && <em> {v.type === 'beta' ? fr`bêta` : 'alpha'}</em>}</strong>
        <small className="clip">{ago(v.date)}{kind === 'modpack' && ` · Minecraft ${v.gameVersions.slice(-3).join(', ')}`}{v === best && ` · ${fr`conseillée`}`}</small></span></div>
        {kind !== 'modpack' && inst?.content.some(c => c.versionId === v.id) ? <button disabled>{fr`Installée`}</button>
          : <button className={v === best ? 'primary' : undefined} onClick={() => { close(); install(v.id) }}><Download />{fr`Installer`}</button>}</li>)}</ul>}
  </Dialog>
}
