// Generates the PNG icons from public/icon.svg and a placeholder start sound.
// Run with: npm run assets
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const svg = readFileSync('public/icon.svg');
for (const [name, size] of [
  ['apple-touch-icon.png', 180],
  ['pwa-192.png', 192],
  ['pwa-512.png', 512],
]) {
  await sharp(svg, { density: 300 }).resize(size, size).flatten({ background: '#0b1530' }).png().toFile(`public/${name}`);
}

// Placeholder start sound: three rising notes. Replace public/sounds/start.wav
// with your own recording ("nach Hause") whenever you like.
const rate = 22050;
const notes = [
  [523.25, 0.0],
  [659.25, 0.16],
  [783.99, 0.32],
];
const length = Math.floor(rate * 1.0);
const samples = new Float32Array(length);
for (const [freq, start] of notes) {
  for (let i = Math.floor(start * rate); i < length; i++) {
    const t = i / rate - start;
    const env = Math.min(1, t / 0.01) * Math.exp(-t * 5);
    samples[i] += 0.3 * env * (Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(4 * Math.PI * freq * t));
  }
}
const wav = Buffer.alloc(44 + length * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + length * 2, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(length * 2, 40);
for (let i = 0; i < length; i++) {
  wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
}
writeFileSync('public/sounds/start.wav', wav);
console.log('assets written');
