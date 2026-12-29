import { fr } from '../shared/i18n'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HttpError, getJson, request } from './net'

export interface Account { name: string; uuid: string; refreshToken: string; token: string; expires: number }

const MS = 'https://login.microsoftonline.com/consumers/oauth2/v2.0'
const SCOPE = 'XboxLive.signin offline_access'
const form = (o: Record<string, string>): RequestInit => ({ method: 'POST', body: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
const post = (o: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(o), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } })
interface MsToken { access_token: string; refresh_token: string }

const page = (title: string, text: string) => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Basalt</title>
<body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#14171b;color:#e9ecef;font:16px/1.5 system-ui">
<h1 style="margin:0">${title}</h1><p style="color:#a3acb7">${text}</p>`

/**
 * Connexion dans le navigateur (OAuth avec PKCE). Microsoft renvoie le joueur vers
 * un petit serveur local, ouvert seulement pendant la connexion.
 */
export async function login(clientId: string, open: (url: string) => void, signal: AbortSignal): Promise<Account> {
  const verifier = randomBytes(48).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  const server = createServer()
  try {
    await new Promise<void>((ok, ko) => { server.once('error', ko); server.listen(0, '127.0.0.1', ok) })
    const redirect = `http://localhost:${(server.address() as AddressInfo).port}`
    const code = await new Promise<string>((ok, ko) => {
      const timer = setTimeout(() => ko(new Error('La connexion a pris trop de temps. Recommence.')), 10 * 60_000)
      const cancel = () => ko(new Error('Connexion annulée'))
      server.once('close', () => { clearTimeout(timer); signal.removeEventListener('abort', cancel) })
      signal.addEventListener('abort', cancel)
      if (signal.aborted) return cancel()
      server.on('request', (req, res) => {
        const q = new URL(req.url ?? '/', redirect).searchParams
        // On ignore tout ce qui ne vient pas de notre propre demande.
        if (q.get('state') !== state) { res.writeHead(404).end(); return }
        const value = q.get('code')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
        res.end(value ? page(fr`Compte Microsoft reconnu`, fr`Tu peux fermer cet onglet et revenir dans Basalt.`) : page(fr`Connexion annulée`, fr`Reviens dans Basalt pour recommencer.`))
        if (value) ok(value)
        else ko(new Error(q.get('error') === 'access_denied' ? 'Connexion annulée' : `Microsoft a refusé la connexion (${q.get('error')})`))
      })
      open(`${MS}/authorize?${new URLSearchParams({
        client_id: clientId, response_type: 'code', redirect_uri: redirect, scope: SCOPE, state, prompt: 'select_account',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      })}`)
    })
    const r = await request(`${MS}/token`, form({ client_id: clientId, grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, scope: SCOPE }))
    const t = await r.json() as any
    if (!r.ok) throw new Error(`Microsoft a refusé la connexion (${t.error ?? r.status})`)
    return await minecraft(t)
  } finally { server.close() }
}

export async function refresh(clientId: string, a: Account): Promise<Account> {
  if (a.expires > Date.now() + 10 * 60_000) return a
  const r = await request(`${MS}/token`, form({ client_id: clientId, grant_type: 'refresh_token', refresh_token: a.refreshToken, scope: SCOPE }))
  if (!r.ok) throw new Error('Ta session a expiré. Reconnecte ton compte Microsoft.')
  return minecraft(await r.json() as MsToken)
}

const XBOX_ERRORS: Record<string, string> = {
  2148916233: "Ce compte Microsoft n'a pas de profil Xbox. Crée-le sur xbox.com puis recommence.",
  2148916235: "Xbox Live n'est pas disponible dans ton pays.",
  2148916238: "C'est un compte enfant : un adulte doit l'ajouter à une famille Microsoft.",
}

async function minecraft(ms: MsToken): Promise<Account> {
  const xbl = await getJson<any>('https://user.auth.xboxlive.com/user/authenticate', post({
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${ms.access_token}` },
    RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT',
  }))
  const r = await request('https://xsts.auth.xboxlive.com/xsts/authorize', post({
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] }, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT',
  }))
  const xsts = await r.json().catch(() => ({})) as any
  if (!r.ok) throw new Error(XBOX_ERRORS[xsts.XErr] ?? `Xbox Live a refusé la connexion (${xsts.XErr ?? r.status})`)
  let mc: { access_token: string; expires_in: number }
  try {
    mc = await getJson('https://api.minecraftservices.com/authentication/login_with_xbox', post({ identityToken: `XBL3.0 x=${xsts.DisplayClaims.xui[0].uhs};${xsts.Token}` }))
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) throw new Error("Ton application Azure n'est pas encore approuvée par Mojang")
    throw e
  }
  try {
    const p = await getJson<{ id: string; name: string }>('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: `Bearer ${mc.access_token}` } })
    return { name: p.name, uuid: p.id, token: mc.access_token, expires: Date.now() + mc.expires_in * 1000, refreshToken: ms.refresh_token }
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw new Error('Ce compte ne possède pas Minecraft Java')
    throw e
  }
}
