// Écrit dist/README.md : les liens directs vers toutes les versions publiées.
import { mkdir, writeFile } from 'node:fs/promises'

const REPO = 'kctusgaming-collab/basalt', token = process.env.GH_TOKEN
const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
if (!res.ok) throw new Error(`GitHub répond ${res.status}`)
const all = (await res.json()).filter(r => !r.draft && !r.prerelease).sort((a, b) => b.published_at.localeCompare(a.published_at))
if (!all.length) throw new Error('Aucune version publiée')

const link = (r, ending, label) => {
  const f = r.assets.find(a => a.name.endsWith(ending))
  return f ? `[${label}](${f.browser_download_url}) (${Math.round(f.size / 1048576)} Mo)` : '—'
}
const row = r => `| [${r.tag_name.slice(1)}](${r.html_url}) | ${new Date(r.published_at).toLocaleDateString('fr', { dateStyle: 'long', timeZone: 'Europe/Paris' })} | ${link(r, '.dmg', 'Mac')} | ${link(r, '.exe', 'Windows')} |`
const [last] = all
await mkdir('dist', { recursive: true })
await writeFile('dist/README.md', `# Télécharger Basalt

## Dernière version : ${last.tag_name.slice(1)}

- **Mac** (puces Apple et Intel) : ${link(last, '.dmg', 'télécharger le .dmg')}
- **Windows** : ${link(last, '.exe', "télécharger l'installateur")}

Pour l'installation, suis le [guide](../README.md#installer-sur-mac-macos-13-ou-plus). Ensuite, Basalt se met à jour tout seul.

## Toutes les versions

| Version | Date | Mac | Windows |
| --- | --- | --- | --- |
${all.map(row).join('\n')}

Cette page est mise à jour automatiquement à chaque publication.

## Code signing policy

[Code signing policy](../docs/code-signing-policy.md) · [Privacy policy](../docs/privacy.md)
`)
