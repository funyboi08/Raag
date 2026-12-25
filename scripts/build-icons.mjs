// Draws every icon size from brand/icon.svg shapes: Mac .icns, Android launcher layers and the in-app logo.
import sharp from 'sharp'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const svg = readFileSync(root + 'web/public/icon.svg', 'utf8')
const inner = svg.replace(/^<svg[^>]*>|<\/svg>\s*$/g, '')

// macOS art sits in an 824 square inside a 1024 canvas, with a soft shadow and a glass rim.
// The shadow is drawn apart: art that goes through a filter comes out with bands in its dark colours.
const mac = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter><linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f5f0e8" stop-opacity=".42"/><stop offset=".3" stop-color="#f5f0e8" stop-opacity=".08"/><stop offset=".7" stop-color="#f5f0e8" stop-opacity=".04"/><stop offset="1" stop-color="#f5f0e8" stop-opacity=".2"/></linearGradient></defs><rect x="100" y="112" width="824" height="824" rx="187" opacity=".38" filter="url(#s)"/><svg x="100" y="100" width="824" height="824" viewBox="0 0 512 512">${inner}</svg><rect x="103" y="103" width="818" height="818" rx="184" fill="none" stroke="url(#rim)" stroke-width="6"/></svg>`
const set = root + 'build/Raag.iconset'
rmSync(set, { recursive: true, force: true }); mkdirSync(set, { recursive: true }); mkdirSync(root + 'brand', { recursive: true })
await Promise.all([16, 32, 128, 256, 512].flatMap(n => [[n, ''], [n * 2, '@2x']].map(([px, tag]) => sharp(Buffer.from(mac), { density: 300 }).resize(px, px).png().toFile(`${set}/icon_${n}x${n}${tag}.png`))))
execFileSync('iconutil', ['-c', 'icns', set, '-o', root + 'macos/Resources/Raag.icns'])
await sharp(Buffer.from(mac), { density: 300 }).resize(1024, 1024).png().toFile(root + 'brand/raag-icon-1024.png')
writeFileSync(root + 'brand/icon.svg', svg)
console.log('icons built')
