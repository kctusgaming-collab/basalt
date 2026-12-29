import { build } from 'esbuild'
const common = { bundle: true, platform: 'node', target: 'node22', logLevel: 'warning', define: { 'process.env.BASALT_CURSEFORGE_KEY': JSON.stringify(process.env.BASALT_CURSEFORGE_KEY ?? '') } }
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs', format: 'cjs', external: ['electron', 'original-fs'] })
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/main/preload.cjs', format: 'cjs', external: ['electron', 'original-fs'] })
// Le moteur seul, sans Electron : utilisé par les tests.
await build({ ...common, entryPoints: ['src/core/index.ts'], outfile: 'dist/core/index.cjs', format: 'cjs' })
