// Menyalin mesin ffmpeg (WASM) dari node_modules ke public/ffmpeg.
// Dijalankan otomatis sebelum `npm run dev` dan `npm run build`.
import { copyFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm');
const dest = join(root, 'public', 'ffmpeg');

if (!existsSync(src)) {
  console.error('Folder @ffmpeg/core belum ada. Jalankan `npm install` dulu.');
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
  copyFileSync(join(src, f), join(dest, f));
}
console.log('✓ Mesin ffmpeg disalin ke public/ffmpeg');

// Mesin deteksi wajah (MediaPipe) untuk fitur "Fokus narasumber"
const mpSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const mpDest = join(root, 'public', 'mediapipe');
if (!existsSync(mpSrc)) {
  console.error('Folder @mediapipe/tasks-vision belum ada. Jalankan `npm install` dulu.');
  process.exit(1);
}
mkdirSync(mpDest, { recursive: true });
for (const f of readdirSync(mpSrc)) copyFileSync(join(mpSrc, f), join(mpDest, f));
console.log('✓ Mesin deteksi wajah disalin ke public/mediapipe');
