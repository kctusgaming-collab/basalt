import type { Server, ServerStatus } from '../shared/types'

/** Ce que Basalt sait d'un serveur surveillé. `off` : nombre de réponses manquées d'affilée. */
export interface Watch { off: number; closed: boolean; crowded: boolean }
export type Alert = { kind: 'open' | 'players'; players: number }

/** Compare la nouvelle réponse d'un serveur à ce qu'on savait, et dit s'il faut prévenir le joueur. */
export function watch(before: Watch | undefined, now: ServerStatus, { alertOpen, alertPlayers }: Pick<Server, 'alertOpen' | 'alertPlayers'>): [Watch, Alert | null] {
  const players = now.players ?? 0
  // Une réponse perdue arrive : il en faut deux d'affilée pour croire le serveur fermé.
  if (!now.online) { const off = (before?.off ?? 0) + 1; return [{ off, closed: (before?.closed ?? false) || off >= 2, crowded: off >= 2 ? false : before?.crowded ?? false }, null] }
  const enough = !!alertPlayers && players >= alertPlayers
  // Autour du seuil, un joueur qui sort et revient ne doit pas prévenir dix fois.
  const crowded = enough || (!!before?.crowded && !!alertPlayers && players >= alertPlayers * .7)
  const next = { off: 0, closed: false, crowded }
  // À la première réponse, on apprend l'état sans rien dire : le joueur vient d'ouvrir Basalt.
  if (!before) return [next, null]
  if (before.closed && alertOpen) return [next, { kind: 'open', players }]
  return [next, enough && !before.crowded ? { kind: 'players', players } : null]
}
