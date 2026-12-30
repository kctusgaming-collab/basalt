// Dessine build/icon.png (1024 px) et build/icon.ico (Windows, avec convert d'ImageMagick). À relancer seulement si l'icône change.
// Le logo : le soleil se lève derrière des colonnes de basalte. Sous 48 px, trois colonnes au lieu de cinq, comme dans src/ui/Logo.tsx.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')
const face = (fill, ...p) => `<polygon points="${p.map(q => q.join()).join(' ')}" fill="${fill}"/>`
const column = ([x, t, w, d]) => face('#4a3657', [x - w, t], [x, t], [x, 112], [x - w, 112]) + face('#352744', [x, t], [x + w, t], [x + w, 112], [x, 112]) + face('#64476b', [x - w / 2, t], [x + w / 2, t], [x + w / 2, 112], [x - w / 2, 112])
  + face('#ff9d7a', [x - w, t], [x - w / 2, t - d], [x + w / 2, t - d], [x + w, t], [x + w / 2, t + d], [x - w / 2, t + d])
const full = [[10, 60], [90, 50], [30, 50], [70, 66], [50, 72]].map(([x, t]) => [x, t, 13.4, 5.2]), small = [[14, 58], [86, 50], [50, 74]].map(([x, t]) => [x, t, 24, 9])
/** margin : bord vide autour de l'icône, en centièmes, comme le veut macOS. */
const svg = (size, margin, columns, r) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-margin} ${-margin} ${100 + 2 * margin} ${100 + 2 * margin}" style="display:block"><defs><clipPath id="c"><rect width="100" height="100" rx="22.5"/></clipPath><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5a3f86"/><stop offset=".62" stop-color="#f58a78"/></linearGradient></defs>
<g clip-path="url(#c)"><rect width="100" height="100" fill="url(#g)"/><circle cx="50" cy="${columns === small ? 38 : 43}" r="${r}" fill="#ffe0a3"/>${columns.map(column).join('')}</g></svg>`
const br = await chromium.launch(), dir = mkdtempSync(join(tmpdir(), 'icone-'))
const draw = async (path, size, ...a) => { const p = await br.newPage({ viewport: { width: size, height: size } }); await p.setContent(`<body style="margin:0;background:none">${svg(size, ...a)}`); await p.screenshot({ path, omitBackground: true }); await p.close(); return path }
await draw('build/icon.png', 1024, 12.14, full, 21)
const files = []
for (const s of [256, 128, 64, 48, 32, 24, 16]) files.push(await draw(join(dir, `${s}.png`), s, 2, ...(s < 48 ? [small, 25] : [full, 21])))
execFileSync('convert', [...files, 'build/icon.ico'])
// Logos du Microsoft Store, aux tailles qu'il demande.
const logo = 'build/appx', center = async (name, w, h, icon) => {
  const p = await br.newPage({ viewport: { width: w, height: h } })
  await p.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:none">${svg(icon, 2, ...(icon < 48 ? [small, 25] : [full, 21]))}`)
  await p.screenshot({ path: join(logo, name), omitBackground: true }); await p.close()
}
mkdirSync(logo, { recursive: true })
for (const [name, w, h, icon] of [['StoreLogo', 50, 50, 46], ['Square44x44Logo', 44, 44, 42], ['Square150x150Logo', 150, 150, 84], ['Wide310x150Logo', 310, 150, 84]]) {
  await center(`${name}.png`, w, h, icon); await center(`${name}.scale-200.png`, w * 2, h * 2, icon * 2)
}
for (const s of [16, 24, 32, 48, 256]) for (const plate of ['', '_altform-unplated']) await center(`Square44x44Logo.targetsize-${s}${plate}.png`, s, s, s)
await br.close()
