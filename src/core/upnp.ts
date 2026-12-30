import { createSocket } from 'node:dgram'
import { request } from 'node:http'
import { networkInterfaces } from 'node:os'

/* Ouvre un port sur la box avec UPnP, le protocole qu'utilisent aussi les consoles de jeu. Rien ne passe par un service extérieur. */

const isPrivate = (ip: string) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/.test(ip)
/** Adresse de cet ordinateur sur le réseau de la maison. */
export function homeAddress(all = networkInterfaces()): string | undefined {
  const found = Object.entries(all).flatMap(([name, l]) => (l ?? []).filter(a => a.family === 'IPv4' && !a.internal && isPrivate(a.address) && !a.address.startsWith('169.254.')).map(a => ({ name, ip: a.address })))
  const rank = (f: { name: string; ip: string }) => (/docker|veth|vmnet|virtual|vethernet|wsl|utun|tun|tap|bridge|zerotier|hamachi|radmin/i.test(f.name) ? 10 : 0) + (f.ip.startsWith('192.168.') ? 0 : f.ip.startsWith('10.') ? 1 : 2)
  return found.sort((a, b) => rank(a) - rank(b))[0]?.ip
}

interface Reply { status: number; body: string; local: string }
function http(url: URL, o: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((ok, ko) => {
    const r = request(url, { method: o.method ?? 'GET', headers: { ...o.headers, ...(o.body && { 'Content-Length': String(Buffer.byteLength(o.body)) }) }, timeout: 5000, agent: false }, res => {
      let body = ''
      const local = res.socket.localAddress?.replace(/^::ffff:/, '') ?? ''
      res.setEncoding('utf8').on('data', (d: string) => { body += d; if (body.length > 1024 ** 2) r.destroy(new Error('Réponse illisible')) }).on('end', () => ok({ status: res.statusCode ?? 0, body, local }))
    })
    r.on('timeout', () => r.destroy(new Error('Réponse trop lente'))).on('error', ko).end(o.body)
  })
}

/** Adresses des fiches de description des box trouvées sur le réseau. */
function search(target: { address: string; port: number }, wait: number): Promise<URL[]> {
  return new Promise(ok => {
    const found = new Map<string, URL>(), s = createSocket({ type: 'udp4', reuseAddr: true })
    const end = () => { clearTimeout(timer); try { s.close() } catch { /* déjà fermé */ } ok([...found.values()]) }
    const timer = setTimeout(end, wait)
    s.on('error', end)
    s.on('message', (m, from) => {
      const at = /^location:\s*(http:\/\/\S+)/im.exec(m.toString())?.[1]
      // La fiche doit venir de l'appareil qui a répondu, et d'une adresse de la maison.
      try { const u = new URL(at!); if (u.hostname === from.address && isPrivate(from.address)) found.set(u.href, u) } catch { /* réponse incomplète */ }
    })
    s.bind(0, target.address.startsWith('127.') ? '127.0.0.1' : homeAddress(), () => {
      for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'urn:schemas-upnp-org:service:WANIPConnection:1', 'upnp:rootdevice']) {
        s.send(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`, target.port, target.address, () => {})
      }
    })
  })
}

interface Gateway { url: URL; type: string; local: string }
async function gateway(at: URL): Promise<Gateway | null> {
  const { body, local } = await http(at)
  const base = /<URLBase>\s*([^<\s]+)/i.exec(body)?.[1] ?? at.href
  for (const [, s] of body.matchAll(/<service>([\s\S]*?)<\/service>/gi)) {
    const type = /<serviceType>\s*(urn:schemas-upnp-org:service:WAN(?:IP|PPP)Connection:\d)/i.exec(s)?.[1], path = /<controlURL>\s*([^<\s]+)/i.exec(s)?.[1]
    if (!type || !path) continue
    const url = new URL(path, base)
    if (url.hostname === at.hostname && url.protocol === 'http:') return { url, type, local }
  }
  return null
}
class SoapError extends Error { constructor(readonly code: number) { super(`UPnP ${code}`) } }
async function call(g: Gateway, action: string, args: Record<string, string | number> = {}): Promise<string> {
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${g.type}">${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`
  const r = await http(g.url, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${g.type}#${action}"` }, body })
  if (r.status !== 200) throw new SoapError(Number(/<errorCode>\s*(\d+)/i.exec(r.body)?.[1]) || r.status)
  return r.body
}

/** Durée demandée à la box : si Basalt s'arrête d'un coup, le port se referme tout seul. */
const LEASE = 7200
export interface Opened { ip: string; renew: () => Promise<void>; close: () => Promise<void> }
/** Demande à la box de laisser entrer les joueurs sur ce port. */
export async function openPort(port: number, target = { address: '239.255.255.250', port: 1900 }, wait = 3500): Promise<Opened> {
  const boxes = (await Promise.all((await search(target, wait)).map(u => gateway(u).catch(() => null)))).filter(g => g !== null)
  if (!boxes.length) throw new Error("Ta box n'a pas répondu. L'ouverture automatique (UPnP) y est peut-être désactivée.")
  let why: unknown
  for (const g of boxes) try {
    const ip = /<NewExternalIPAddress>\s*([\d.]+)/i.exec(await call(g, 'GetExternalIPAddress'))?.[1] ?? ''
    if (!ip || isPrivate(ip)) throw new Error("Ton opérateur ne te donne pas d'adresse publique : personne ne peut entrer directement chez toi.")
    const map = async () => {
      const args = (lease: number) => ({ NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP', NewInternalPort: port, NewInternalClient: g.local, NewEnabled: 1, NewPortMappingDescription: 'Basalt Minecraft', NewLeaseDuration: lease })
      // 725 : certaines box n'acceptent que les ouvertures sans limite de temps.
      await call(g, 'AddPortMapping', args(LEASE)).catch(e => { if (e instanceof SoapError && (e.code === 725 || e.code === 402)) return call(g, 'AddPortMapping', args(0)); throw e })
    }
    await map()
    return { ip, renew: map, close: async () => { await call(g, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' }) } }
  } catch (e) { why = e }
  if (why instanceof SoapError) throw new Error(why.code === 718 ? `Le port ${port} est déjà ouvert vers un autre appareil de la maison. Choisis un autre port.` : `Ta box a refusé d'ouvrir le port (erreur ${why.code}).`)
  throw why
}
