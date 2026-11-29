import { exec, runExclusive, safeDelete, withMountedFile } from './ffmpeg';

/**
 * Ubah video yang tidak bisa diputar browser (AVI, sebagian MKV/MOV) jadi MP4.
 * Coba salin aliran dulu (cepat, tanpa render ulang); kalau gagal, render ulang ke H.264/AAC.
 */
export async function toPlayableMp4(file: File, onProgress: (r: number, msg: string) => void, canPlay: (f: File) => Promise<boolean>): Promise<File> {
  const name = file.name.replace(/\.[^.]+$/, '') + '.mp4';
  const run = (args: string[], msg: string) =>
    runExclusive((ff) =>
      withMountedFile(ff, file, async (path) => {
        try {
          await exec(ff, ['-i', path, ...args, '-movflags', '+faststart', '-y', 'conv.mp4'], (r) => onProgress(r, msg));
          const data = (await ff.readFile('conv.mp4')) as Uint8Array;
          return new File([new Uint8Array(data)], name, { type: 'video/mp4' });
        } finally {
          await safeDelete(ff, 'conv.mp4');
        }
      }),
    );
  try {
    const copy = await run(['-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy'], 'Menyalin video ke MP4');
    if (await canPlay(copy)) return copy;
  } catch { /* lanjut render ulang */ }
  return run(
    ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k'],
    'Mengubah video ke MP4 (render ulang, bisa beberapa menit)',
  );
}
