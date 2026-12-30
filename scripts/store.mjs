// Fabrique le paquet du Microsoft Store, sous Windows, après `npm run build`. Le Store le signe lui-même.
// STORE_NAME, STORE_PUBLISHER et STORE_PUBLISHER_NAME : « Identité du produit » dans l'Espace partenaires.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { build, Platform } from 'electron-builder'

const { STORE_NAME: identityName, STORE_PUBLISHER: publisher, STORE_PUBLISHER_NAME: publisherDisplayName } = process.env
if (!identityName || !publisher?.startsWith('CN=') || !publisherDisplayName) throw new Error("Donne STORE_NAME, STORE_PUBLISHER (il commence par CN=) et STORE_PUBLISHER_NAME")
const { version } = JSON.parse(readFileSync('package.json', 'utf8')), [major, minor, patch] = version.split('.').map(Number)
// Le Store refuse un numéro qui commence par 0, et garde le dernier pour lui : 0.20.1 devient 1.20.1.0.
const storeVersion = `${major + 1}.${minor}.${patch}.0`
const template = readFileSync(join(dirname(createRequire(import.meta.url).resolve('app-builder-lib/package.json')), 'templates', 'appx', 'appxmanifest.xml'), 'utf8')
if (!template.includes('Version="${version}"')) throw new Error('Le modèle du paquet a changé')
const manifest = resolve('build', 'appxmanifest.xml')
writeFileSync(manifest, template.replace('Version="${version}"', `Version="${storeVersion}"`))
await build({ targets: Platform.WINDOWS.createTarget('appx'), config: { extends: './electron-builder.yml', appx: { applicationId: 'Basalt', identityName, publisher, publisherDisplayName, displayName: 'Basalt', backgroundColor: 'transparent', languages: ['fr-FR', 'en-US'], customManifestPath: manifest, minVersion: '10.0.17763.0', maxVersionTested: '10.0.26100.0', artifactName: 'Basalt-${version}-store.${ext}' } } })
console.log(`Paquet ${storeVersion} prêt`)
