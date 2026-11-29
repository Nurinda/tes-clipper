import type { Aspect, Clip, Part } from '../types';
import { CHANNELS } from './channels';
import { cropExpr, needsZoom, splitCropAll, splitExpr, splitOutRanges, splitSegments, zoomExpr } from './framing';
import { outDuration, partsOf } from './segments';
import { allEffects, fxFlashExpr, fxGrayEnable, fxShakeExpr, fxZoomExpr, hasZoomFx } from './effects';
import { ASPECT_RATIO } from '../types';

export interface ExportOptions {
  res: 480 | 720 | 1080;
  quality: 'cepat' | 'seimbang' | 'bagus';
  mode: 'render' | 'cepat';
  srt: boolean;
  thumb: boolean;
  meta: boolean;
}

export const DEFAULT_EXPORT: ExportOptions = { res: 720, quality: 'cepat', mode: 'render', srt: true, thumb: true, meta: true };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function outputSize(aspect: Aspect, res: number, srcW: number, srcH: number): [number, number] {
  if (aspect === 'asli') {
    const r = srcW / srcH;
    return r >= 1 ? [even(res * r), even(res)] : [even(res), even(res / r)];
  }
  const [aw, ah] = ASPECT_RATIO[aspect];
  if (aw >= ah) return [even((res * aw) / ah), even(res)];
  return [even(res), even((res * ah) / aw)];
}

const QUALITY = {
  cepat: { preset: 'ultrafast', crf: '28' },
  seimbang: { preset: 'veryfast', crf: '24' },
  bagus: { preset: 'fast', crf: '21' },
} as const;

const n = (v: number, d = 3) => String(Number(v.toFixed(d)));

export interface RenderInput {
  clip: Clip;
  input: string;
  output: string;
  W: number;
  H: number;
  srcW: number;
  srcH: number;
  opts: ExportOptions;
  assPath: string | null;
  fontsDir: string;
  wmPath: string | null;
  musicPath: string | null;
  /** berkas endtag (video dengan green screen) dan pengaturannya */
  endtag: { path: string; dur: number; lead: number; key: string } | null;
}

export const FPS = 30;

/** Durasi akhir video hasil, termasuk endtag. */
export function finalDuration(clip: Clip, endtag: RenderInput['endtag']): number {
  const out = outDuration(clip);
  if (!endtag) return out;
  return Math.max(out, out - Math.min(endtag.lead, out * 0.5) + endtag.dur);
}

export function buildRenderArgs(r: RenderInput): string[] {
  const { clip, W, H } = r;
  const speed = clip.speed || 1;
  const parts = partsOf(clip);
  const outDur = outDuration(clip);
  const total = finalDuration(clip, r.endtag);

  // satu input per bagian (klip lompat), semuanya dari berkas yang sama
  const args: string[] = [];
  for (const p of parts) args.push('-ss', n(p.s), '-t', n(p.e - p.s), '-i', r.input);
  let idx = parts.length;
  let wmIdx = -1;
  let musicIdx = -1;
  let endIdx = -1;
  if (r.wmPath) { args.push('-i', r.wmPath); wmIdx = idx++; }
  if (r.musicPath) { args.push('-stream_loop', '-1', '-i', r.musicPath); musicIdx = idx++; }
  if (r.endtag) { args.push('-i', r.endtag.path); endIdx = idx++; }

  const graph: string[] = [];
  let vsrc = '[0:v]';
  let asrc = '[0:a]';
  if (parts.length > 1) {
    const ins = parts.map((_, i) => `[${i}:v][${i}:a]`).join('');
    graph.push(`${ins}concat=n=${parts.length}:v=1:a=1[cv][ca]`);
    vsrc = '[cv]';
    asrc = '[ca]';
  }

  // ---------- video ----------
  const pre = `${speed !== 1 ? `setpts=PTS/${n(speed, 4)},` : ''}fps=${FPS},`;
  let chain = '';
  const cover = clip.fit === 'crop' || clip.fit === 'fokus' || clip.aspect === 'asli';
  if (cover) {
    const tracked = clip.fit === 'fokus' && clip.framing.status === 'done' && clip.framing.keys.length > 0;
    const xe = tracked ? cropExpr(clip, 'x', r.srcW, r.srcH) : n(clip.posX);
    const ye = tracked ? cropExpr(clip, 'y', r.srcW, r.srcH) : n(clip.posY);
    chain =
      `${vsrc}${pre}crop=w='min(iw,ih*${W}/${H})':h='min(ih,iw*${H}/${W})'` +
      `:x='(iw-ow)*(${xe})':y='(ih-oh)*(${ye})',scale=${W}:${H},setsar=1`;
  } else if (clip.fit === 'fit') {
    chain = `${vsrc}${pre}scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
  } else {
    const bw = even(W / 8);
    const bh = even(H / 8);
    graph.push(`${vsrc}${pre}split[a][b]`);
    graph.push(
      `[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},scale=${bw}:${bh},boxblur=2:1,scale=${W}:${H},setsar=1[bg]`,
    );
    graph.push(`[b]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg]`);
    chain = `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`;
  }

  // zoom halus: perbesar pelan-pelan tiap shot, pusat sedikit di atas tengah (area wajah)
  if (needsZoom(clip)) {
    chain += `,zoompan=z='${zoomExpr(clip, FPS)}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*0.42':d=1:s=${W}x${H}:fps=${FPS},setsar=1`;
  }

  // layar terbagi atas-bawah saat dua orang terlihat (orang kiri di atas, kanan di bawah)
  const segs = cover ? splitSegments(clip) : [];
  const ranges = segs.length ? splitOutRanges(clip, segs) : [];
  if (ranges.length) {
    const { cw, ch } = splitCropAll(segs, r.srcW, r.srcH);
    const pw = even(cw * r.srcW), ph = even(ch * r.srcH);
    const hH = even(H / 2);
    // sumber dipecah: satu untuk bingkai biasa, dua untuk potongan wajah
    chain = chain.replace(vsrc + pre, '[sm]');
    graph.push(`${vsrc}${pre}split=3[sm][sa][sb]`);
    graph.push(`${chain}[mz]`);
    for (const who of ['a', 'b'] as const) {
      graph.push(
        `[s${who}]crop=w=${pw}:h=${ph}:x='${splitExpr(clip, segs, who, 'x', r.srcW, r.srcH)}':y='${splitExpr(clip, segs, who, 'y', r.srcW, r.srcH)}',` +
        `scale=${W}:${who === 'a' ? hH : H - hH},setsar=1[t${who}]`,
      );
    }
    // garis pemisah tipis di antara dua orang
    const line = Math.max(2, even(H * 0.004));
    graph.push(`[ta][tb]vstack=inputs=2,drawbox=x=0:y=${hH - line / 2}:w=iw:h=${line}:color=black@0.9:t=fill,setsar=1[sv]`);
    const en = ranges.map((x) => `between(t,${n(x.s)},${n(x.e - 0.001)})`).join('+');
    chain = `[mz][sv]overlay=0:0:enable='${en}'`;
  }

  // efek: zoom/goyang (zoompan kedua, setelah layar terbagi), kilat (eq), hitam putih (hue)
  const fx = allEffects(clip);
  if (hasZoomFx(fx)) {
    const tv = `(on/${FPS})`;
    chain += `,zoompan=z='${fxZoomExpr(fx, tv)}'` +
      `:x='clip((iw-iw/zoom)/2+iw*(${fxShakeExpr(fx, tv, 'x')}),0,iw-iw/zoom)'` +
      `:y='clip((ih-ih/zoom)*0.42+ih*(${fxShakeExpr(fx, tv, 'y')}),0,ih-ih/zoom)':d=1:s=${W}x${H}:fps=${FPS},setsar=1`;
  }
  const flash = fxFlashExpr(fx);
  if (clip.brightness !== 0 || clip.contrast !== 1 || clip.saturation !== 1 || flash) {
    chain += flash
      ? `,eq=brightness='${n(clip.brightness)}+${flash}':contrast=${n(clip.contrast)}:saturation=${n(clip.saturation)}:eval=frame`
      : `,eq=brightness=${n(clip.brightness)}:contrast=${n(clip.contrast)}:saturation=${n(clip.saturation)}`;
  }
  const gray = fxGrayEnable(fx);
  if (gray) chain += `,hue=s=0:enable='${gray}'`;
  if (clip.fadeIn > 0) chain += `,fade=t=in:st=0:d=${n(clip.fadeIn)}`;
  if (clip.fadeOut > 0 && !r.endtag) chain += `,fade=t=out:st=${n(Math.max(0, outDur - clip.fadeOut))}:d=${n(clip.fadeOut)}`;
  if (r.assPath) chain += `,ass=${r.assPath}:fontsdir=${r.fontsDir}`;

  let vlabel = '[v0]';
  if (wmIdx >= 0) {
    graph.push(`${chain}[vw]`);
    const wmW = even((W * clip.watermark.size) / 100);
    const ch = clip.watermark.source === 'channel' && clip.channel ? CHANNELS[clip.channel] : null;
    const mx = ch ? Math.round((W * ch.logoInset[0]) / 100) : Math.round(W * 0.04);
    // inset atas mengikuti guideline untuk video tegak; untuk rasio lain pakai margin biasa
    const my = ch && H > W ? Math.round((H * ch.logoInset[1]) / 100) : mx;
    const pos: Record<string, string> = {
      ka: `W-w-${mx}:${my}`, ki: `${mx}:${my}`, ba: `W-w-${mx}:H-h-${my}`, bi: `${mx}:H-h-${my}`,
    };
    graph.push(`[${wmIdx}:v]scale=${wmW}:-1,format=rgba,colorchannelmixer=aa=${n(clip.watermark.opacity, 2)}[wm]`);
    graph.push(`[vw][wm]overlay=${pos[clip.watermark.corner]}${vlabel}`);
  } else {
    graph.push(`${chain}${vlabel}`);
  }

  // ---------- bar progres ----------
  if (clip.progress) {
    const bh = Math.max(4, even(H * 0.006));
    const col = (clip.channel ? CHANNELS[clip.channel].accent : '#FFFFFF').replace('#', '0x');
    graph.push(`color=c=${col}:s=${W}x${bh}:r=${FPS}:d=${n(outDur + 0.5)}[pbar]`);
    graph.push(`${vlabel}[pbar]overlay=x='-W+W*t/${n(outDur)}':y=H-h:eof_action=pass:shortest=0[vp]`);
    vlabel = '[vp]';
  }

  // ---------- endtag ----------
  if (r.endtag && endIdx >= 0) {
    const et = r.endtag;
    const start = Math.max(0, outDur - Math.min(et.lead, outDur * 0.5));
    // klip ditahan di frame terakhir sampai endtag selesai; bagian hijau endtag memperlihatkan klip di bawahnya
    graph.push(`${vlabel}tpad=stop_mode=clone:stop_duration=${n(total - outDur + 0.5)},trim=0:${n(total)},setpts=PTS-STARTPTS[vbase]`);
    graph.push(
      `[${endIdx}:v]fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,` +
      `chromakey=color=${et.key}:similarity=0.28:blend=0.06,format=yuva420p,setpts=PTS-STARTPTS+${n(start)}/TB[etv]`,
    );
    graph.push(`[vbase][etv]overlay=0:0:eof_action=repeat,format=yuv420p[vout]`);
  } else {
    graph.push(`${vlabel}format=yuv420p[vout]`);
  }

  // ---------- audio ----------
  const a: string[] = [];
  if (clip.volume !== 1) a.push(`volume=${n(clip.volume, 2)}`);
  if (clip.normalize) a.push('dynaudnorm=f=150:g=15');
  if (speed !== 1) {
    let s = speed;
    while (s < 0.5) { a.push('atempo=0.5'); s /= 0.5; }
    while (s > 2) { a.push('atempo=2'); s /= 2; }
    a.push(`atempo=${n(s, 4)}`);
  }
  if (clip.fadeIn > 0) a.push(`afade=t=in:st=0:d=${n(clip.fadeIn)}`);
  const fo = r.endtag ? Math.max(clip.fadeOut, 0.6) : clip.fadeOut;
  if (fo > 0) a.push(`afade=t=out:st=${n(Math.max(0, outDur - fo))}:d=${n(fo)}`);

  const q = QUALITY[r.opts.quality];
  const enc = [
    '-c:v', 'libx264', '-preset', q.preset, '-crf', q.crf, '-pix_fmt', 'yuv420p', '-r', String(FPS),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', '-t', n(total), '-y', r.output,
  ];

  let alabel = '[a0]';
  graph.push(`${asrc}${a.length ? a.join(',') : 'anull'}${alabel}`);
  if (musicIdx >= 0) {
    const mf = [`volume=${n(clip.musicVolume, 2)}`, `atrim=0:${n(outDur)}`, 'asetpts=PTS-STARTPTS'];
    const mfo = Math.max(fo, 1);
    mf.push(`afade=t=out:st=${n(Math.max(0, outDur - mfo))}:d=${n(mfo)}`);
    graph.push(`[${musicIdx}:a]${mf.join(',')}[a1]`);
    graph.push(`${alabel}[a1]amix=inputs=2:duration=first:dropout_transition=0,volume=2[am]`);
    alabel = '[am]';
  }
  // isi sisa durasi (endtag) dengan hening
  graph.push(`${alabel}aresample=48000,apad,atrim=0:${n(total)}[aout]`);

  return [...args, '-filter_complex', graph.join(';'), '-map', '[vout]', '-map', '[aout]', ...enc];
}

/** Potong cepat tanpa render ulang. Untuk klip lompat, tiap bagian dipotong lalu disambung. */
export function buildCopyArgs(clip: Clip, input: string, output: string, part?: Part): string[] {
  const p = part ?? { s: clip.start, e: clip.end };
  return [
    '-ss', n(p.s), '-i', input, '-t', n(p.e - p.s),
    '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
    '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', '-y', output,
  ];
}

export function buildConcatCopyArgs(list: string, output: string): string[] {
  return ['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-y', output];
}
