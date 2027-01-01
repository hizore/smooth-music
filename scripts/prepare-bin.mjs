// Downloads the official yt-dlp Windows standalone binary into server/bin/ for desktop packaging.
// Never commit the binary itself: it is verified against the official SHA-256 checksums from the
// yt-dlp/yt-dlp GitHub release (or GitHub asset metadata) before it is placed on disk.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { verifiedBinary } from '../server/binaries.mjs';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binDir = path.join(projectDir, 'server', 'bin');
const destination = path.join(binDir, 'yt-dlp.exe');
const force = process.argv.includes('--force');

if (process.platform !== 'win32') {
  console.log('prepare:bin нужен только для сборки под Windows. На этой ОС yt-dlp ищется через pip/PATH.');
  process.exit(0);
}

if (!force && fs.existsSync(destination)) {
  console.log(`yt-dlp.exe уже есть в server/bin (${Math.round(fs.statSync(destination).size / 1024)} КБ). Для обновления: node scripts/prepare-bin.mjs --force`);
  process.exit(0);
}

await fs.promises.mkdir(binDir, { recursive: true });
console.log('Скачиваю официальный yt-dlp.exe и проверяю SHA-256 по SHA2-256SUMS GitHub-релиза…');
await verifiedBinary(
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
  'yt-dlp.exe',
  destination,
  { timeout: 180_000, maxBytes: 80_000_000 },
  'yt-dlp/yt-dlp',
);
console.log('Готово, контрольная сумма проверена:', destination, `${Math.round(fs.statSync(destination).size / 1024)} КБ`);
