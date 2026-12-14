// Generates the PNG icons from public/icon.svg.
// Run with: npm run assets
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const svg = readFileSync('public/icon.svg');
for (const [name, size] of [
  ['apple-touch-icon.png', 180],
  ['pwa-192.png', 192],
  ['pwa-512.png', 512],
]) {
  await sharp(svg, { density: 300 }).resize(size, size).flatten({ background: '#0b1530' }).png().toFile(`public/${name}`);
}

console.log('icons written');
