import { ArrowLeft, Download, FilePlus, FolderGit2, RefreshCw, ImagePlus, Package, Plus, Share2, Trash2, Upload } from 'lucide-react'
import { useState } from 'react'
import { fr } from '../shared/i18n'
import { describe, fits, newer, rightLoader } from '../shared/ranges'
import type { OwnProject, OwnVersion, Received } from '../shared/types'
import { Emblem } from './Columns'
import { Dialog, Empty, loaderName, type Shared } from './common'
import { ago, api, fileSize } from './lib'
import { PublishDialog } from './Publish'

const Icon = ({ p }: { p: OwnProject }) => p.icon ? <img src={p.icon} alt="" width={56} height={56} /> : <span className="noicon"><Package /></span>
const target = (v: OwnVersion) => [v.loaders.map(l => loaderName({ loader: l })).join(', '), describe(v.minecraft)].filter(Boolean).join(' ')
export const receivedText = (n: number) => n > 1 ? fr`${n} versions ajoutées` : n ? fr`1 version ajoutée` : fr`Tu as déjà toutes ses versions`
/** Montre ce qui vient d'arriver : un projet de mod, ou l'instance d'une invitation. */
export function showReceived(r: Received, { go, say }: Pick<Shared, 'go' | 'say'>) {
  if (!r.invite) { go({ page: 'projects', open: r.id }); say(receivedText(r.added)); return }
  const { name, server, again } = r.invite
  if (again) { go({ page: 'instance', id: r.id }); say(fr`Tu suis déjà ${name} : Basalt a vérifié ses changements`); return }
  go(server ? { page: 'servers' } : { page: 'instance', id: r.id })
  say(server ? fr`${name} est prête. Clique sur Rejoindre pour retrouver ton ami.` : fr`${name} est prête`)
}
const count = (n: number) => n > 1 ? fr`${n} versions` : n ? fr`1 version` : fr`Aucune version`

/** Page « Mods perso » : la liste des projets, ou l'un d'eux. */
export function ProjectsPage(p: Shared & { open?: string; from?: string }) {
  const { state, go, run, say, open } = p
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState(false)
  const current = state.projects.find(x => x.id === open)
  if (current) return <ProjectPage key={current.id} {...p} project={current} />
  const show = (id: string) => go({ page: 'projects', open: id })
  const pick = () => run(async () => { const r = await api.addToProject(); if (r) showReceived(r, p) })
  const buttons = <div className="actions"><button onClick={() => setCreating(true)}><Plus />{fr`Nouveau projet`}</button><button onClick={() => setLinking(true)}><FolderGit2 />{fr`Depuis GitHub`}</button><button className="primary" onClick={pick}><FilePlus />{fr`Importer`}</button></div>
  return <><div className="head"><h1>{fr`Mods perso`}</h1>{state.projects.length > 0 && buttons}</div>
    {!state.projects.length ? <Empty title={fr`Aucun projet`}><p>{fr`Importe les fichiers .jar de tes propres mods : Basalt crée un projet par mod, range ses versions et l'installe dans tes instances.`} {fr`Tu peux aussi ouvrir un projet .basalt qu'un autre joueur t'a envoyé.`}</p>{buttons}</Empty>
      : <ul className="rows">{state.projects.map(x => <li key={x.id}><button className="row-main" onClick={() => show(x.id)}><Icon p={x} />
        <span className="row-text"><strong className="clip">{x.name}</strong><small className="clip">{x.versions[0] ? `${x.versions[0].number} · ${target(x.versions[0])} · ${count(x.versions.length)}` : count(0)}</small></span></button></li>)}</ul>}
    {linking && <LinkDialog {...p} close={() => setLinking(false)} done={r => { setLinking(false); show(r.id) }} />}
    {creating && <Dialog title={fr`Nouveau projet`} close={() => setCreating(false)}><form onSubmit={e => {
      e.preventDefault()
      const f = new FormData(e.currentTarget)
      void run(async () => { const id = await api.createProject({ name: String(f.get('name')), description: String(f.get('description')) }); show(id) })
    }}>
      <label>{fr`Nom`}<input name="name" required maxLength={60} autoFocus /></label>
      <label>{fr`Description`}<textarea name="description" rows={3} maxLength={500} /></label>
      <div className="actions end"><button className="primary">{fr`Créer le projet`}</button></div></form></Dialog>}
  </>
}

function ProjectPage({ project: p, state, go, run, say, from }: Shared & { project: OwnProject; from?: string }) {
  const [installing, setInstalling] = useState<OwnVersion | null>(null)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [linking, setLinking] = useState(false)
  const origin = state.instances.find(i => i.id === from)
  const users = state.instances.flatMap(i => { const c = i.content.find(c => c.projectId === p.id); return c ? [{ i, c, next: newer(p, i, c.versionId, c.versionName) }] : [] })
  const late = users.filter(u => u.next && !state.running.includes(u.i.id))
  const wait = async (fn: () => Promise<unknown>) => { setBusy(true); await run(fn); setBusy(false) }
  const add = () => wait(async () => { const r = await api.addToProject(p.id); if (r) say(receivedText(r.added)) })
  // Passe par les mises à jour de l'instance, pour que l'onglet Contenu permette d'annuler.
  const update = (list: typeof users) => wait(async () => {
    for (const { i } of list) await api.applyUpdates(i.id, (await api.checkUpdates(i.id)).filter(u => u.versionId.startsWith(p.id)))
    say(list.length > 1 ? fr`${p.name} est à jour dans ${list.length} instances` : fr`${p.name} est à jour dans ${list[0].i.name}`)
  })
  const save = (name: 'name' | 'description', el: HTMLInputElement | HTMLTextAreaElement) => {
    const v = el.value.trim()
    if (name === 'name' && !v) el.value = p.name
    else if (v !== p[name]) void run(() => api.updateProject(p.id, { [name]: v }))
  }
  return <>
    <button className="link back" onClick={() => go(origin ? { page: 'instance', id: origin.id, tab: 'content', focus: p.id } : { page: 'projects' })}><ArrowLeft />{origin ? fr`Retour à ${origin.name}` : fr`Mods perso`}</button>
    <div className="own"><button className="own-icon" aria-label={fr`Choisir une icône`} title={fr`Choisir une icône`} onClick={() => run(() => api.chooseProjectIcon(p.id))}>{p.icon ? <img src={p.icon} alt="" /> : <ImagePlus />}</button>
      <div><input className="own-name" aria-label={fr`Nom`} defaultValue={p.name} maxLength={60} onBlur={e => save('name', e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        <textarea key={p.description} aria-label={fr`Description`} placeholder={fr`Ajoute une description`} rows={2} maxLength={500} defaultValue={p.description} onBlur={e => save('description', e.currentTarget)} /></div>
      {p.versions.length > 0 && <button onClick={() => setPublishing(true)}><Upload />{fr`Publier`}</button>}
      {p.versions.length > 0 && <button onClick={() => setSharing(true)}><Share2 />{fr`Partager`}</button>}
      <button className="icon" aria-label={fr`Supprimer le projet`} title={fr`Supprimer le projet`} onClick={() => setRemoving(true)}><Trash2 /></button></div>
    {p.github && <div className="pack" data-warn={!!p.github.problem || undefined}><FolderGit2 /><span><strong><button className="link" onClick={() => run(() => api.openExternal(`https://github.com/${p.github!.repo}`))}>{p.github.repo}</button></strong>
      <small>{p.github.problem ?? (p.github.checked ? fr`Vérifié ${ago(p.github.checked)}. Les nouvelles versions arrivent toutes seules.` : fr`Les nouvelles versions arrivent toutes seules.`)}</small>
      <label className="auto"><input type="checkbox" className="switch" checked={!!p.github.auto} onChange={e => { const auto = e.target.checked; void run(() => api.updateProject(p.id, { auto })) }} />{fr`Les installer aussi dans mes instances`}</label></span>
      <button disabled={busy} onClick={() => wait(async () => { const n = await api.checkProject(p.id); say(receivedNow(n)) })}><RefreshCw className={busy ? 'spin' : undefined} />{fr`Vérifier`}</button>
      <button className="link" disabled={busy} onClick={() => run(() => api.unlinkProject(p.id))}>{fr`Délier`}</button></div>}
    <div className="head"><h2>{fr`Versions`}</h2><div className="actions">{!p.github && <button disabled={busy} onClick={() => setLinking(true)}><FolderGit2 />{fr`Relier à GitHub`}</button>}{p.versions.length > 0 && <button disabled={busy} onClick={add}><FilePlus />{fr`Ajouter une version`}</button>}</div></div>
    {!p.versions.length ? <Empty title={fr`Aucune version`}><p>{fr`Ajoute le fichier .jar de ton mod, ou dépose-le dans cette fenêtre. Basalt y lit son numéro et sa version de Minecraft.`}</p><button className="primary" disabled={busy} onClick={add}><FilePlus />{fr`Ajouter une version`}</button></Empty>
      : <ul className="rows compact">{p.versions.map((v, n) => <li key={v.id}><div className="row-main"><span className="row-text"><strong className="clip">{v.number}</strong><small className="clip">{target(v)} · {fileSize(v.size)} · {fr`ajoutée`}{' '}{ago(v.added)}{v.published && <> · <button className="link" onClick={() => run(() => api.openExternal(v.published!))}>{fr`sur Modrinth`}</button></>}</small></span></div>
        <button className={n ? undefined : 'primary'} disabled={busy} onClick={() => setInstalling(v)}><Download />{fr`Installer`}</button>
        <button className="icon" aria-label={fr`Supprimer la version ${v.number}`} title={fr`Supprimer`} disabled={busy} onClick={() => run(() => api.removeProjectVersion(p.id, v.id))}><Trash2 /></button></li>)}</ul>}
    {users.length > 0 && <><div className="head"><h2>{fr`Installé dans`}</h2>{late.length > 1 && <button className="primary" disabled={busy} onClick={() => update(late)}><Download />{fr`Tout mettre à jour (${late.length})`}</button>}</div>
      <ul className="rows compact">{users.map(u => <li key={u.i.id}><button className="row-main" onClick={() => go({ page: 'instance', id: u.i.id, tab: 'content', focus: p.id })}><Emblem inst={u.i} size={40} /><span className="row-text"><strong className="clip">{u.i.name}</strong><small className="clip">{u.c.versionName}{u.next && u.next.number !== u.c.versionName && ` → ${u.next.number}`}{u.next?.number === u.c.versionName && fr` · nouveau fichier disponible`}</small></span></button>
        {u.next && <button disabled={busy || state.running.includes(u.i.id)} onClick={() => update([u])}><Download />{fr`Mettre à jour`}</button>}</li>)}</ul></>}
    {installing && <InstallDialog {...{ state, p, v: installing, close: () => setInstalling(null) }} install={id => wait(async () => { const l = await api.installProject(id, p.id, 'mod', installing.id); say(fr`Ajouté à ${state.instances.find(i => i.id === id)!.name} : ${l.join(', ')}`) })} />}
    {linking && <LinkDialog {...{ state, run, say }} project={p} close={() => setLinking(false)} done={r => { setLinking(false); say(receivedNow(r.added)) }} />}
    {publishing && <PublishDialog {...{ p, state, run, say }} close={() => setPublishing(false)} />}
    {sharing && <ShareDialog p={p} close={() => setSharing(false)} share={ids => run(async () => { if (await api.shareProject(p.id, ids)) { setSharing(false); say(fr`Le fichier est prêt, tu peux l'envoyer`) } })} />}
    {removing && <Dialog title={fr`Supprimer « ${p.name} » ?`} close={() => setRemoving(false)}><p>{fr`Basalt efface ses copies des fichiers .jar. Les originaux et les mods déjà installés dans tes instances restent.`}</p>
      <div className="actions end"><button onClick={() => setRemoving(false)}>{fr`Garder`}</button><button className="danger" onClick={() => run(async () => { await api.removeProject(p.id); go({ page: 'projects' }) })}>{fr`Supprimer`}</button></div></Dialog>}
  </>
}

const receivedNow = (n: number) => n > 1 ? fr`${n} versions ajoutées` : n ? fr`1 version ajoutée` : fr`Rien de nouveau`

/** Relie un projet à un dépôt, ou en crée un depuis ce dépôt. */
function LinkDialog({ state, run, say, project, close, done }: Pick<Shared, 'state' | 'run' | 'say'> & { project?: OwnProject; close: () => void; done: (r: Received) => void }) {
  const [repo, setRepo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog title={project ? fr`Relier ${project.name} à GitHub` : fr`Un mod depuis GitHub`} close={close}><div className="github">
    <form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); await api.linkProject(project?.id, repo).then(done, x => setError((x as Error).message)); setBusy(false) }}>
      <label>{fr`Adresse du dépôt`}<input value={repo} onChange={e => setRepo(e.target.value)} placeholder="https://github.com/nom/mon-mod" required spellCheck={false} autoComplete="off" autoFocus /></label>
      <small>{fr`Basalt prend les fichiers .jar des Releases, ou ceux rangés dans un dossier du dépôt.`} {fr`Un mod est un programme : accepte seulement ceux des personnes en qui tu as confiance.`}</small>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions end"><button className="primary" disabled={busy || !repo.trim()}><FolderGit2 />{busy ? fr`Lecture…` : fr`Relier`}</button></div></form>
    <GithubKey {...{ state, run, say }} /></div></Dialog>
}

/** Page de GitHub déjà remplie : une clé qui peut seulement lire, valable un an. */
const NEW_KEY = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: 'Basalt Launcher', description: 'Lecture seule / Read only', contents: 'read', expires_in: '366' })}`
/** Clé GitHub, utile pour les dépôts privés. */
export function GithubKey({ state, run, say }: Pick<Shared, 'state' | 'run' | 'say'>) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (k: string) => { setBusy(true); if (await run(() => api.setGithubKey(k))) { setKey(''); say(k ? fr`Clé GitHub ajoutée` : fr`Clé oubliée`) } setBusy(false) }
  if (state.github) return <div className="line"><span>{fr`Dépôts privés activés`}<small>{fr`Ta clé reste chiffrée sur cet ordinateur.`}</small></span><button disabled={busy} onClick={() => save('')}>{fr`Retirer la clé`}</button></div>
  return <form onSubmit={e => { e.preventDefault(); void save(key) }}><label>{fr`Clé GitHub, pour un dépôt privé`}<div className="pair"><input type="password" value={key} autoComplete="off" spellCheck={false} onChange={e => setKey(e.target.value)} /><button disabled={busy || !key.trim()}>{busy ? fr`Vérification…` : fr`Ajouter`}</button></div>
    <small>{fr`Sur la page de GitHub, choisis tes dépôts, puis copie la clé ici. Elle permet seulement de lire.`}{' '}<button type="button" className="link" onClick={() => run(() => api.openExternal(NEW_KEY))}>{fr`créer ma clé`}</button></small></label></form>
}

/** Choix des versions à mettre dans le fichier .basalt. */
function ShareDialog({ p, close, share }: { p: OwnProject; close: () => void; share: (ids: string[]) => Promise<unknown> }) {
  const [off, setOff] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const chosen = p.versions.filter(v => !off.includes(v.id))
  return <Dialog title={fr`Partager ${p.name}`} close={close}>
    <p>{fr`Basalt met le projet dans un fichier. Envoie-le comme tu veux : l'autre joueur le dépose dans son Basalt et retrouve le mod, son icône et ses versions.`}</p>
    <ul className="rows compact versions">{p.versions.map(v => <li key={v.id}><label className="row-main check"><input type="checkbox" checked={!off.includes(v.id)} onChange={e => setOff(e.target.checked ? off.filter(x => x !== v.id) : [...off, v.id])} />
      <span className="row-text"><strong className="clip">{v.number}</strong><small className="clip">{target(v)} · {fileSize(v.size)}</small></span></label></li>)}</ul>
    <div className="actions end"><small className="note">{fr`Environ ${fileSize(chosen.reduce((n, v) => n + v.size, 0))}`}</small><button className="primary" disabled={busy || !chosen.length} onClick={async () => { setBusy(true); await share(chosen.map(v => v.id)); setBusy(false) }}><Share2 />{fr`Créer le fichier`}</button></div>
  </Dialog>
}

/** Instances où cette version peut aller. Une autre version de Minecraft est signalée, pas interdite. */
function InstallDialog({ state, p, v, close, install }: { state: Shared['state']; p: OwnProject; v: OwnVersion; close: () => void; install: (id: string) => void }) {
  const list = state.instances.filter(i => rightLoader(v, i)).sort((a, b) => Number(fits(v, b)) - Number(fits(v, a)))
  return <Dialog title={fr`Installer ${p.name} ${v.number}`} close={close}>
    {!list.length ? <p>{fr`Aucune instance ne convient : ce mod demande ${target(v)}.`}</p> : <ul className="rows compact versions">{list.map(i => {
      const here = i.content.some(c => c.versionId === v.id), live = state.running.includes(i.id)
      return <li key={i.id}><div className="row-main"><Emblem inst={i} size={40} /><span className="row-text"><strong className="clip">{i.name}</strong><small className="clip" data-warn={!fits(v, i) || undefined}>{i.mcVersion} · {loaderName(i)}{!fits(v, i) && fr` · prévu pour ${describe(v.minecraft)}`}</small></span></div>
        <button className={fits(v, i) && !here ? 'primary' : undefined} disabled={here || live} onClick={() => { close(); install(i.id) }}>{here ? fr`Installée` : live ? fr`En cours` : <><Download />{fr`Installer`}</>}</button></li>
    })}</ul>}
  </Dialog>
}
