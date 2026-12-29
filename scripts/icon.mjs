// Dessine build/icon.png (1024 px). À relancer seulement si l'icône change.
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
const hex = (x, y, w, d) => `${x - w},${y} ${x - w / 2},${y - d} ${x + w / 2},${y - d} ${x + w},${y} ${x + w / 2},${y + d} ${x - w / 2},${y + d}`
const col = (x, t, top) => { const w = 150, d = 74, b = 1000; return `
<polygon points="${x - w},${t} ${x - w / 2},${t + d} ${x - w / 2},${b} ${x - w},${b}" fill="#39414b"/>
<rect x="${x - w / 2}" y="${t + d}" width="${w}" height="${b}" fill="#535e6a"/>
<polygon points="${x + w / 2},${t + d} ${x + w},${t} ${x + w},${b} ${x + w / 2},${b}" fill="#2a3038"/>
<polygon points="${hex(x, t, w, d)}" fill="${top}"/>` }
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath></defs>
<g clip-path="url(#c)"><rect width="1024" height="1024" fill="#171b20"/>${col(512, 330, '#f0cd45')}${col(287, 520, '#8b97a4')}${col(737, 590, '#8b97a4')}${col(512, 720, '#aab4bf')}</g></svg>`
const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1024, height: 1024 } })
await p.setContent(`<body style="margin:0">${svg}`)
await p.screenshot({ path: 'build/icon.png', omitBackground: true })
await b.close()
