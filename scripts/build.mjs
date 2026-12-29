import { build } from 'esbuild'
import { mkdirSync, copyFileSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
for (const name of [
  'index.html',
  'styles.css',
  'areas.css',
  'leaderboard.css',
  'monitor.css',
  'activity-screen.css',
  'public.css',
  'inventory.css',
  'office.css',
  'management.css',
  'desk-browser.css',
  'arcade.css',
  'logo.svg',
])
  copyFileSync('web/' + name, 'dist/' + name)
for (const [file, name] of [
  ['@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal', 'dm'],
  ['@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal', 'mono'],
])
  copyFileSync('node_modules/' + file + '.woff2', 'dist/' + name + '.woff2')
await build({
  entryPoints: ['web/main.js'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: 'chunk-[hash]',
  minify: true,
  target: 'chrome125',
  logLevel: 'info',
  legalComments: 'inline',
})
