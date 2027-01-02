import { AsyncLocalStorage } from 'node:async_hooks'

const current = new AsyncLocalStorage<AbortSignal>()

/** Le joueur a changé d'avis : ce n'est pas une panne. */
export class Cancelled extends Error { constructor() { super('Lancement arrêté') } }

/** Tout ce que fait `fn`, téléchargements et outils compris, s'arrête quand `signal` le demande. */
export const cancellable = <T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> => current.run(signal, fn)
export const stopSignal = (): AbortSignal | undefined => current.getStore()
export const checkStop = (): void => { if (current.getStore()?.aborted) throw new Cancelled() }
