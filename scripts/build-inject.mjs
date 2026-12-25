// Bundles the scripts that the native shells inject into service pages.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../web/', import.meta.url))
await build({
  entryPoints: { engine: root + 'src/engine/index.ts', reader: root + 'src/engine/reader.ts', media: root + 'src/engine/media.ts' },
  outdir: root + 'dist/inject', bundle: true, minify: true, format: 'iife', target: ['safari17', 'chrome111'], charset: 'utf8',
})
console.log('inject scripts built')
