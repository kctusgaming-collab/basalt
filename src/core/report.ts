import { homedir, hostname, userInfo } from 'node:os'

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Retire d'un texte ce qui identifie le joueur ou donne accès à son compte. */
export function redact(text: string, names: string[] = [], home = homedir(), user = userInfo().username, host = hostname()): string {
  let s = text
    // Jetons de connexion, en entier.
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jeton>').replace(/(--accessToken|token:|accessToken["':=\s]+|x-api-key["':=\s]+)\s*[^\s,"'\]]+/gi, '$1 <jeton>')
    .replace(/\$2[aby]\$\d\d\$[\w./]{20,}/g, '<clé>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]*[a-z]{2,}/gi, m => /@\d|\.jar$/i.test(m) ? m : '<e-mail>')
    .replace(/\b(?!127\.|0\.0\.0\.0)(?:\d{1,3}\.){3}\d{1,3}(:\d+)\b/g, '<adresse>')
    .replace(/(Connecting to )[^\s,]+/g, '$1<adresse>')
  for (const h of new Set([home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')])) if (h.length > 3) s = s.replaceAll(h, '~')
  s = s.replace(/([/\\]Users[/\\]|\/home\/)[^/\\\s:"']+/g, '$1<joueur>')
  for (const n of [...names, user, host]) if (n.length > 2) s = s.replace(new RegExp(`(?<![\\w-])${escape(n)}(?![\\w-])`, 'gi'), '<joueur>')
  return s
}
