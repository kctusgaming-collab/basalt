import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api, Events } from '../shared/types'

const METHODS: (keyof Api)[] = ['state', 'gameVersions', 'loaderVersions', 'createInstance', 'updateInstance', 'deleteInstance', 'openFolder', 'openDataFolder', 'checkApp', 'updateApp', 'play', 'playOfficial', 'stop', 'logs',
  'search', 'installProject', 'installModpack', 'importMrpack', 'findForeign', 'findForeignIn', 'importForeign', 'toggleContent', 'removeContent', 'saveSettings', 'login', 'reopenLogin', 'cancelLogin', 'logout', 'openExternal', 'dismissTask',
  'duplicateInstance', 'chooseIcon', 'clearIcon', 'styleInstance', 'chooseArt', 'exportPack', 'importFiles', 'worlds', 'allWorlds', 'saveList', 'deleteList', 'checkList', 'installList', 'backupWorld', 'restoreBackup', 'deleteWorld', 'screenshots', 'screenshot', 'cropScreenshot', 'screenshotArt', 'share', 'shareLink', 'follow',
  'checkUpdates', 'applyUpdates', 'undoUpdate', 'packUpdate', 'updatePack', 'detachPack', 'changeVersion', 'storage', 'createHost', 'startHost', 'stopHost', 'restartHost', 'deleteHost', 'hostCommand', 'hostProps', 'saveHostProps', 'updateHost', 'hostRules', 'setHostRule', 'startSearch', 'answerSearch', 'stopSearch', 'hostPlayers', 'hostPlayer', 'hostMemory', 'servers', 'saveServer', 'removeServer', 'pingServer', 'takeServers', 'invite', 'sessions', 'backupAll', 'chooseBackupDir', 'createProject', 'addToProject', 'shareProject', 'updateProject', 'linkProject', 'unlinkProject', 'checkProject', 'setGithubKey', 'rustInfo', 'rustMods', 'convertMods', 'installRust', 'chooseRust', 'openRust', 'playRust', 'readRustMod', 'addRustMod', 'removeRustMod', 'setModrinthKey', 'publishInfo', 'publishVersion', 'pageHints', 'createPage', 'transferable', 'exportAll', 'openTransfer', 'importAll', 'chooseProjectIcon', 'removeProject', 'removeProjectVersion', 'skins', 'browseSkins', 'keepSkin', 'addSkins', 'updateSkin', 'removeSkin', 'wearSkin', 'exportSkin', 'clean', 'report', 'ignoreMissing', 'setCurseforgeKey', 'project', 'projectVersions', 'dismissCrash', 'easyVersion', 'takeFormer']
contextBridge.exposeInMainWorld('basaltPath', (f: File) => webUtils.getPathForFile(f))

contextBridge.exposeInMainWorld('basalt', Object.fromEntries(METHODS.map(m => [m, async (...args: unknown[]) => {
  // Les erreurs passent en valeur : Electron ajouterait sinon un préfixe technique au message.
  const r = await ipcRenderer.invoke('api', m, args)
  if ('error' in r) throw new Error(r.error)
  return r.value
}])))
contextBridge.exposeInMainWorld('basaltOn', (name: keyof Events, fn: (data: unknown) => void) => {
  if (!['state', 'log', 'alert'].includes(name)) return () => {}
  const h = (_: unknown, data: unknown) => fn(data)
  ipcRenderer.on(name, h)
  return () => { ipcRenderer.off(name, h) }
})
