// Creates the start sound public/sounds/start.wav: a synthetic, raspy voice
// saying "nach Hause". Uses the speech synthesis built into macOS, then lowers
// and roughens it. Run with: npm run voice [-- <voice name>]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const voice = process.argv[2] ?? 'Grandpa (Deutsch (Deutschland))';
const RATE = 22050;
const raw = join(mkdtempSync(join(tmpdir(), 'voice-')), 'raw.wav');
execFileSync('say', ['-v', voice, '-r', '95', '-o', raw, `--data-format=LEI16@${RATE}`, 'nach, Hause']);

// Read the 16-bit mono samples from the WAV's data chunk.
const buf = readFileSync(raw);
let off = 12;
while (buf.toString('ascii', off, off + 4) !== 'data') off += 8 + buf.readUInt32LE(off + 4);
const n = Math.floor(Math.min(buf.readUInt32LE(off + 4), buf.length - off - 8) / 2);
let x = new Float32Array(n);
for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(off + 8 + i * 2) / 32768;

// Trim silence at both ends.
const loud = (v) => Math.abs(v) > 0.02;
let a = 0;
let b = n - 1;
while (a < b && !loud(x[a])) a++;
while (b > a && !loud(x[b])) b--;
x = x.subarray(Math.max(0, a - 400), Math.min(n, b + 2000));

// Lower and slow down: play back at 80 % speed (linear interpolation).
const SPEED = 0.8;
const y = new Float32Array(Math.floor(x.length / SPEED));
for (let i = 0; i < y.length; i++) {
  const p = i * SPEED;
  const k = Math.floor(p);
  y[i] = x[k] + (x[Math.min(k + 1, x.length - 1)] - x[k]) * (p - k);
}

// Roughen: fast flutter in loudness, a slow wobble, and soft clipping for rasp.
let peak = 0;
for (let i = 0; i < y.length; i++) {
  const t = i / RATE;
  const flutter = 1 - 0.5 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 42 * t));
  const wobble = 1 - 0.15 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 5 * t));
  y[i] = Math.tanh(4 * y[i] * flutter * wobble);
  peak = Math.max(peak, Math.abs(y[i]));
}
const fade = Math.floor(RATE * 0.03);
for (let i = 0; i < y.length; i++) {
  const edge = Math.min(1, i / fade, (y.length - 1 - i) / fade);
  y[i] = (y[i] / peak) * 0.9 * edge;
}

const wav = Buffer.alloc(44 + y.length * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + y.length * 2, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(y.length * 2, 40);
for (let i = 0; i < y.length; i++) wav.writeInt16LE(Math.round(y[i] * 32767), 44 + i * 2);
writeFileSync('public/sounds/start.wav', wav);
console.log(`start.wav: ${(y.length / RATE).toFixed(2)} s, voice ${voice}`);
