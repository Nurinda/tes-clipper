import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import type { Aspect, Clip, FaceBoxes, FrameKey, Framing, Part } from '../types';
import { ASPECT_RATIO } from '../types';
import { getFrame } from './cover';
import { mappedParts, partsOf } from './segments';
import { clamp } from './utils';

/* ------------------------------------------------------------------ */
/* Pendeteksi wajah (MediaPipe Face Landmarker, berjalan di browser)    */
/* ------------------------------------------------------------------ */

let lm: Promise<FaceLandmarker> | null = null;

function getLandmarker(): Promise<FaceLandmarker> {
  if (!lm) {
    lm = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const base = import.meta.env.BASE_URL;
      const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe`);
      return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}models/face_landmarker.task`, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 4,
        outputFaceBlendshapes: true,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
      });
    })().catch((e) => { lm = null; throw e; });
  }
  return lm;
}

interface Face { x: number; y: number; w: number; h: number; jaw: number }
interface Sample { t: number; faces: Face[]; thumb: Float32Array }

const TW = 32, TH = 18;
function thumbOf(c: HTMLCanvasElement): Float32Array {
  const t = document.createElement('canvas');
  t.width = TW; t.height = TH;
  const ctx = t.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(c, 0, 0, TW, TH);
  const d = ctx.getImageData(0, 0, TW, TH).data;
  const out = new Float32Array(TW * TH * 3);
  for (let i = 0; i < TW * TH; i++) { out[i * 3] = d[i * 4]; out[i * 3 + 1] = d[i * 4 + 1]; out[i * 3 + 2] = d[i * 4 + 2]; }
  return out;
}
function diff(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

const TILE = 384;
let tileCanvas: HTMLCanvasElement | null = null;

/** Deteksi wajah di satu potongan persegi frame. Detektor MediaPipe lebih peka untuk wajah yang cukup besar,
 *  jadi frame lebar dipecah jadi beberapa persegi supaya wajah di shot sedang/lebar tetap terdeteksi. */
function detectTile(det: FaceLandmarker, src: HTMLCanvasElement, x: number, y: number, sz: number): Face[] {
  if (!tileCanvas) { tileCanvas = document.createElement('canvas'); tileCanvas.width = TILE; tileCanvas.height = TILE; }
  const ctx = tileCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, TILE, TILE);
  ctx.drawImage(src, x, y, sz, sz, 0, 0, TILE, TILE);
  const res = det.detect(tileCanvas);
  const out: Face[] = [];
  res.faceLandmarks.forEach((pts, i) => {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const bs = res.faceBlendshapes?.[i]?.categories ?? [];
    const jaw = bs.find((c) => c.categoryName === 'jawOpen')?.score ?? 0;
    const W = src.width, H = src.height;
    out.push({
      x: clamp((x + ((x0 + x1) / 2) * sz) / W, 0, 1),
      y: clamp((y + ((y0 + y1) / 2) * sz) / H, 0, 1),
      w: ((x1 - x0) * sz) / W,
      h: ((y1 - y0) * sz) / H,
      jaw,
    });
  });
  return out;
}

function squares(W: number, H: number, sz: number): [number, number][] {
  const out: [number, number][] = [];
  const nx = Math.max(1, Math.ceil((W - sz) / (sz * 0.5)) + 1);
  const ny = Math.max(1, Math.ceil((H - sz) / (sz * 0.5)) + 1);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      out.push([nx === 1 ? (W - sz) / 2 : ((W - sz) * i) / (nx - 1), ny === 1 ? (H - sz) / 2 : ((H - sz) * j) / (ny - 1)]);
    }
  }
  return out;
}

function dedupe(faces: Face[]): Face[] {
  const out: Face[] = [];
  for (const f of faces.sort((a, b) => b.w - a.w)) {
    const same = out.find((o) => Math.abs(o.x - f.x) < Math.max(0.04, o.w * 0.6) && Math.abs(o.y - f.y) < Math.max(0.06, o.h * 0.6));
    if (same) same.jaw = Math.max(same.jaw, f.jaw);
    else out.push({ ...f });
  }
  return out;
}

async function sampleAt(file: File, t: number): Promise<Sample> {
  const fr = await getFrame(file, t, 1280);
  const det = await getLandmarker();
  const W = fr.width, H = fr.height;
  const S = Math.min(W, H);
  // persegi besar dulu (sisi = sisi pendek frame), kalau tidak ketemu pakai persegi yang lebih kecil
  let faces = dedupe(squares(W, H, S).flatMap(([x, y]) => detectTile(det, fr, x, y, S)));
  if (!faces.length) faces = dedupe(squares(W, H, S * 0.62).flatMap(([x, y]) => detectTile(det, fr, x, y, S * 0.62)));
  faces = faces.filter((f) => f.w >= 0.025);
  return { t, faces, thumb: thumbOf(fr) };
}

const CUT_DIFF = 18;    // beda rata-rata piksel (0..255) yang dianggap pergantian kamera
const STEP = 1 / 3;     // sampel per 0,33 detik
export const TRANS = 0.6; // lama transisi geser ke narasumber lain (detik)

/** Cari titik potong kamera yang lebih tepat di antara dua sampel. */
async function refineCut(file: File, a: Sample, b: Sample): Promise<Sample> {
  let lo = a, hi = b;
  for (let k = 0; k < 3; k++) {
    const mid = await sampleAt(file, (lo.t + hi.t) / 2);
    if (diff(lo.thumb, mid.thumb) > CUT_DIFF * 0.7) hi = mid; else lo = mid;
  }
  return hi;
}

interface Track { id: number; x: number; y: number; w: number; jaws: { t: number; v: number }[] }

/** Skor bicara: seberapa banyak rahang bergerak dalam ±0,8 detik. */
function talkScore(tr: Track, t: number): number {
  const win = tr.jaws.filter((j) => Math.abs(j.t - t) <= 0.8);
  if (win.length < 2) return 0;
  let s = 0;
  for (let i = 1; i < win.length; i++) s += Math.abs(win[i].v - win[i - 1].v);
  const mean = win.reduce((a, j) => a + j.v, 0) / win.length;
  return s / (win.length - 1) + mean * 0.35;
}

/** Analisis satu bagian video: kembalikan titik bingkai (waktu sumber). */
async function analyzePart(file: File, s: number, e: number, onP: (r: number) => void, boxesOut: FaceBoxes[]): Promise<FrameKey[]> {
  const times: number[] = [];
  for (let t = s + 0.05; t < e - 0.05; t += STEP) times.push(t);
  if (!times.length) times.push((s + e) / 2);

  // 1. ambil sampel + temukan pergantian kamera
  const samples: Sample[] = [];
  const cuts = new Set<Sample>();
  for (let i = 0; i < times.length; i++) {
    const smp = await sampleAt(file, times[i]);
    const prev = samples[samples.length - 1];
    if (prev && diff(prev.thumb, smp.thumb) > CUT_DIFF) {
      const exact = await refineCut(file, prev, smp);
      if (exact !== smp) { samples.push(exact); cuts.add(exact); } else cuts.add(smp);
    }
    samples.push(smp);
    onP((i + 1) / times.length);
  }
  samples.sort((a, b) => a.t - b.t);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (const smp of samples) boxesOut.push({ t: r3(smp.t), f: smp.faces.map((f) => [r3(f.x), r3(f.y), r3(f.w), r3(f.h)]) });

  // 2. per shot: lacak wajah, pilih yang sedang bicara
  const keys: FrameKey[] = [];
  let shot: Sample[] = [];
  const shots: Sample[][] = [];
  for (const smp of samples) {
    if (shot.length && cuts.has(smp)) { shots.push(shot); shot = []; }
    shot.push(smp);
  }
  if (shot.length) shots.push(shot);

  let last = { x: 0.5, y: 0.4 };
  for (const sh of shots) {
    const tracks: Track[] = [];
    const assign: (Track | null)[][] = [];
    for (const smp of sh) {
      const row: (Track | null)[] = [];
      for (const f of smp.faces) {
        let best: Track | null = null, bd = 0.12;
        for (const tr of tracks) { const d = Math.hypot(tr.x - f.x, (tr.y - f.y) * 0.6); if (d < bd) { bd = d; best = tr; } }
        if (!best) { best = { id: tracks.length, x: f.x, y: f.y, w: f.w, jaws: [] }; tracks.push(best); }
        best.x = best.x * 0.6 + f.x * 0.4; best.y = best.y * 0.6 + f.y * 0.4; best.w = Math.max(best.w, f.w);
        best.jaws.push({ t: smp.t, v: f.jaw });
        row.push(best);
      }
      assign.push(row);
    }

    // target per sampel
    let active: Track | null = null;
    let pending: { tr: Track; since: number } | null = null;
    let cur: { x: number; y: number } | null = null;
    let lastKeyT = -1;
    for (let i = 0; i < sh.length; i++) {
      const smp = sh[i];
      const here = assign[i].map((tr, k) => ({ tr: tr!, f: smp.faces[k] }));
      let want: Track | null = active;
      if (here.length === 1) want = here[0].tr;
      else if (here.length > 1) {
        const scored = here.map((h) => ({ ...h, sc: talkScore(h.tr, smp.t) + h.f.w * 0.15 })).sort((a, b) => b.sc - a.sc);
        const curHere = active ? scored.find((x) => x.tr === active) : undefined;
        if (!curHere || scored[0].sc > curHere.sc * 1.25 + 0.01) want = scored[0].tr; else want = active;
      }
      const face = want ? here.find((h) => h.tr === want)?.f : undefined;

      if (i === 0) {
        active = want;
        cur = face ? { x: face.x, y: face.y } : { ...last };
        keys.push({ t: smp.t === sh[0].t && keys.length === 0 ? s : smp.t, x: cur.x, y: cur.y, cut: true });
        lastKeyT = smp.t;
        continue;
      }
      if (want && want !== active) {
        // ganti narasumber: tunggu 0,8 detik supaya tidak bolak-balik
        if (!pending || pending.tr !== want) pending = { tr: want, since: smp.t };
        if (smp.t - pending.since >= 0.8 && face) {
          active = want; pending = null;
          cur = { x: face.x, y: face.y };
          keys.push({ t: Math.max(lastKeyT + 0.2, smp.t - 0.8), x: cur.x, y: cur.y, cut: false });
          lastKeyT = smp.t;
        }
        continue;
      }
      pending = null;
      if (face && cur) {
        // narasumber yang sama bergeser jauh: ikuti pelan-pelan
        const moved = Math.abs(face.x - cur.x) > 0.07 || Math.abs(face.y - cur.y) > 0.12;
        if (moved && smp.t - lastKeyT > 1.2) {
          cur = { x: face.x, y: face.y };
          keys.push({ t: smp.t, x: cur.x, y: cur.y, cut: false });
          lastKeyT = smp.t;
        }
      }
    }
    if (cur) last = cur;
  }
  keys[0] = { ...keys[0], t: s, cut: true };
  return keys;
}

export function framingSig(c: Clip): string {
  return partsOf(c).map((p) => `${p.s.toFixed(2)}-${p.e.toFixed(2)}`).join(',');
}

export function framingFresh(c: Clip): boolean {
  // analisis versi lama belum menyimpan kotak wajah: ulangi supaya subtitle bisa menghindari wajah
  if (c.framing.status === 'done' && !c.framing.boxes) return false;
  return c.framing.status !== 'none' && c.framing.sig === framingSig(c);
}

/** Analisis semua bagian klip. */
export async function analyzeFraming(file: File, c: Clip, onProgress: (r: number) => void): Promise<Framing> {
  const parts = partsOf(c);
  const total = parts.reduce((a, p) => a + (p.e - p.s), 0);
  let done = 0;
  const keys: FrameKey[] = [];
  const boxes: FaceBoxes[] = [];
  try {
    for (const [pi, p] of parts.entries()) {
      const bx: FaceBoxes[] = [];
      const k = await analyzePart(file, p.s, p.e, (r) => onProgress((done + r * (p.e - p.s)) / total), bx);
      // tandai bagian, supaya bagian yang tumpang tindih tidak saling tercampur
      keys.push(...k.map((x) => ({ ...x, p: pi })));
      boxes.push(...bx.map((x) => ({ ...x, p: pi })));
      done += p.e - p.s;
    }
    return { status: 'done', keys, boxes, sig: framingSig(c) };
  } catch (e) {
    console.warn('Analisis bingkai gagal', e);
    return { status: 'failed', keys: [], sig: framingSig(c) };
  }
}

/* ------------------------------------------------------------------ */
/* Menghitung posisi bingkai                                            */
/* ------------------------------------------------------------------ */

const smooth = (u: number) => u * u * (3 - 2 * u);

/** Kunci yang berlaku untuk bagian tertentu (indeks). */
function keysOfPart(c: Clip, i: number): FrameKey[] {
  const p = partsOf(c)[i];
  if (!p) return [];
  return c.framing.keys.filter((k) => (k.p !== undefined ? k.p === i : k.t >= p.s - 0.01 && k.t < p.e));
}

/** Kotak wajah milik bagian tertentu. */
function boxesOfPart(c: Clip, i: number): FaceBoxes[] {
  const p = partsOf(c)[i];
  if (!p || !c.framing.boxes) return [];
  return c.framing.boxes.filter((b) => (b.p !== undefined ? b.p === i : b.t >= p.s - 0.05 && b.t <= p.e + 0.05));
}

/** Pusat wajah pada waktu sumber t. null kalau tidak ada data. */
export function faceAt(c: Clip, t: number, partIdx?: number): { x: number; y: number } | null {
  if (c.framing.status !== 'done' || !c.framing.keys.length) return null;
  let ks: FrameKey[];
  if (partIdx !== undefined) ks = keysOfPart(c, partIdx);
  else {
    const i = partsOf(c).findIndex((p) => t >= p.s - 0.05 && t < p.e + 0.05);
    ks = i >= 0 ? keysOfPart(c, i) : c.framing.keys;
  }
  if (!ks.length) return null;
  let k = 0;
  while (k + 1 < ks.length && ks[k + 1].t <= t) k++;
  const cur = ks[k];
  if (cur.cut || k === 0) return { x: cur.x, y: cur.y };
  const prev = ks[k - 1];
  const u = clamp((t - cur.t) / TRANS, 0, 1);
  const m = smooth(u);
  return { x: prev.x + (cur.x - prev.x) * m, y: prev.y + (cur.y - prev.y) * m };
}

/** Perbandingan lebar/tinggi bingkai keluaran. */
export function frameRatio(aspect: Aspect, srcW: number, srcH: number): number {
  return aspect === 'asli' ? srcW / srcH : ASPECT_RATIO[aspect][0] / ASPECT_RATIO[aspect][1];
}

/** Ubah pusat wajah menjadi posisi potong (0..1) seperti posX/posY. Wajah ditaruh sedikit di atas tengah. */
export function cropPosFromFace(fx: number, fy: number, ar: number, srcW: number, srcH: number): { px: number; py: number } {
  const sr = srcW / srcH;
  let px = 0.5, py = 0.5;
  if (sr > ar) {
    const cw = ar / sr; // lebar potongan relatif
    px = clamp((fx - cw / 2) / (1 - cw), 0, 1);
  } else if (sr < ar) {
    const ch = sr / ar;
    py = clamp((fy - ch * 0.4) / (1 - ch), 0, 1);
  }
  return { px, py };
}

/** Posisi wajah di bingkai keluaran (0..1), dipakai untuk menaruh subtitle di ruang kosong. */
export function faceInFrame(c: Clip, t: number, srcW: number, srcH: number): { x: number; y: number } | null {
  if (c.fit !== 'fokus' && c.fit !== 'crop') return null;
  const ar = frameRatio(c.aspect, srcW, srcH);
  const sr = srcW / srcH;
  const f = c.fit === 'fokus' ? faceAt(c, t) : null;
  if (c.fit === 'fokus' && !f) return null;
  const fx = f ? f.x : null;
  const fy = f ? f.y : null;
  const { px, py } = f ? cropPosFromFace(f.x, f.y, ar, srcW, srcH) : { px: c.posX, py: c.posY };
  if (fx === null || fy === null) return null;
  if (sr > ar) { const cw = ar / sr; return { x: (fx - px * (1 - cw)) / cw, y: fy }; }
  const ch = sr / ar; return { x: fx, y: (fy - py * (1 - ch)) / ch };
}

/** Posisi potong (px, py) di waktu sumber t untuk pratinjau. */
export function cropPosAt(c: Clip, t: number, srcW: number, srcH: number): { px: number; py: number } {
  if (c.fit !== 'fokus') return { px: c.posX, py: c.posY };
  const f = faceAt(c, t);
  if (!f) return { px: c.posX, py: c.posY };
  return cropPosFromFace(f.x, f.y, frameRatio(c.aspect, srcW, srcH), srcW, srcH);
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** Kotak wajah (sudah diperlebar ke rambut dan dagu) di bingkai keluaran (0..1) pada waktu sumber t.
 *  tau = waktu hasil, untuk memperhitungkan zoom. null kalau tidak ada data wajah. */
export function faceRectsInFrame(c: Clip, t: number, tau: number, srcW: number, srcH: number): Rect[] | null {
  if (c.fit !== 'fokus' && c.fit !== 'crop') return null;
  const bx = c.framing.status === 'done' ? c.framing.boxes : undefined;
  if (!bx?.length) return null;
  const pi = partsOf(c).findIndex((p) => t >= p.s - 0.05 && t < p.e + 0.05);
  let best: FaceBoxes | null = null, bd = 0.7;
  for (const b of pi >= 0 ? boxesOfPart(c, pi) : bx) {
    const d = Math.abs(b.t - t);
    if (d < bd) { bd = d; best = b; }
  }
  if (!best) return null;
  const ar = frameRatio(c.aspect, srcW, srcH);
  const sr = srcW / srcH;
  const { px, py } = cropPosAt(c, t, srcW, srcH);
  const z = zoomAt(c, tau);
  const out: Rect[] = [];
  for (const [x, y, w, h] of best.f) {
    // perlebar: rambut/dahi di atas, dagu & leher di bawah, sedikit ke samping
    let x0 = x - w * 0.75, x1 = x + w * 0.75, y0 = y - h * 0.95, y1 = y + h * 0.7;
    if (sr > ar) {
      const cw = ar / sr, off = px * (1 - cw);
      x0 = (x0 - off) / cw; x1 = (x1 - off) / cw;
    } else if (sr < ar) {
      const ch = sr / ar, off = py * (1 - ch);
      y0 = (y0 - off) / ch; y1 = (y1 - off) / ch;
    }
    if (z !== 1) { x0 = 0.5 + (x0 - 0.5) * z; x1 = 0.5 + (x1 - 0.5) * z; y0 = 0.42 + (y0 - 0.42) * z; y1 = 0.42 + (y1 - 0.42) * z; }
    if (x1 <= 0 || x0 >= 1 || y1 <= 0 || y0 >= 1) continue;
    out.push({ x0, y0, x1, y1 });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Zoom halus                                                           */
/* ------------------------------------------------------------------ */

export const ZOOM_AMOUNT = { mati: 0, halus: 0.06, sedang: 0.11 } as const;
const ZOOM_RAMP = 5; // detik untuk mencapai zoom penuh

/** Titik mulai tiap "shot" di waktu hasil (detik). Zoom diulang dari awal setiap shot baru. */
export function zoomStarts(c: Clip): number[] {
  const speed = c.speed || 1;
  const out: number[] = [];
  for (const p of mappedParts(c)) {
    const ks = c.fit === 'fokus' && c.framing.status === 'done' ? keysOfPart(c, p.i).filter((k) => k.cut) : [];
    const ts = ks.length ? ks.map((k) => k.t) : [p.s];
    if (!ks.length) for (let t = p.s + 7; t < p.e - 3; t += 7) ts.push(t);
    for (const t of ts) out.push((p.o + Math.max(0, t - p.s)) / speed);
  }
  return [...new Set(out.map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
}

/** Besar zoom pada waktu hasil τ. */
export function zoomAt(c: Clip, tau: number, starts = zoomStarts(c)): number {
  const A = ZOOM_AMOUNT[c.zoom] ?? 0;
  if (!A) return 1;
  let s = 0;
  for (const v of starts) if (v <= tau + 1e-6) s = v;
  return 1 + A * smooth(clamp((tau - s) / ZOOM_RAMP, 0, 1));
}

/* ------------------------------------------------------------------ */
/* Ekspresi ffmpeg                                                      */
/* ------------------------------------------------------------------ */

const f4 = (v: number) => String(Number(v.toFixed(4)));

/** Rangkai potongan fungsi menjadi ekspresi if() bersarang. pieces: [mulai, ekspresi] urut naik. */
function piecewise(pieces: [number, string][], tv: string): string {
  if (!pieces.length) return '0';
  let expr = pieces[pieces.length - 1][1];
  for (let i = pieces.length - 2; i >= 0; i--) expr = `if(lt(${tv},${f4(pieces[i + 1][0])}),${pieces[i][1]},${expr})`;
  return expr;
}

/** Ekspresi posisi potong x (atau y) untuk filter crop, sebagai fungsi waktu hasil t. */
export function cropExpr(c: Clip, axis: 'x' | 'y', srcW: number, srcH: number): string {
  const ar = frameRatio(c.aspect, srcW, srcH);
  const speed = c.speed || 1;
  const pieces: [number, string][] = [];
  const val = (k: FrameKey) => { const p = cropPosFromFace(k.x, k.y, ar, srcW, srcH); return axis === 'x' ? p.px : p.py; };
  for (const p of mappedParts(c)) {
    const ks = keysOfPart(c, p.i);
    const at = (t: number) => (p.o + Math.max(0, t - p.s)) / speed;
    if (!ks.length) { pieces.push([at(p.s), f4(axis === 'x' ? c.posX : c.posY)]); continue; }
    ks.forEach((k, j) => {
      const v = val(k);
      const t0 = j === 0 ? at(p.s) : at(k.t);
      if (k.cut || j === 0) { pieces.push([t0, f4(v)]); return; }
      const pv = val(ks[j - 1]);
      if (Math.abs(pv - v) < 1e-3) { pieces.push([t0, f4(v)]); return; }
      const d = TRANS / speed;
      // smoothstep: u = (t - t0) / d, nilai = pv + (v - pv) * u²(3 - 2u)
      pieces.push([t0, `${f4(pv)}+${f4(v - pv)}*(st(0,min(1,max(0,(t-${f4(t0)})/${f4(d)})))*0+ld(0)*ld(0)*(3-2*ld(0)))`]);
    });
  }
  // gabungkan potongan yang nilainya sama berturut-turut
  const merged: [number, string][] = [];
  for (const pc of pieces) if (!merged.length || merged[merged.length - 1][1] !== pc[1]) merged.push(pc);
  merged[0][0] = 0;
  return piecewise(merged, 't');
}

/** Ekspresi zoom untuk filter zoompan (waktu = on/30). */
export function zoomExpr(c: Clip, fps: number): string {
  const A = ZOOM_AMOUNT[c.zoom] ?? 0;
  const starts = zoomStarts(c);
  const tv = `(on/${fps})`;
  const pieces: [number, string][] = starts.map((s) => [s, `1+${f4(A)}*(st(0,min(1,max(0,(${tv}-${f4(s)})/${ZOOM_RAMP})))*0+ld(0)*ld(0)*(3-2*ld(0)))`]);
  if (!pieces.length) return '1';
  pieces[0][0] = 0;
  return piecewise(pieces, tv);
}

export function needsZoom(c: Clip): boolean {
  return (ZOOM_AMOUNT[c.zoom] ?? 0) > 0;
}

/* ------------------------------------------------------------------ */
/* Layar terbagi atas-bawah untuk shot dua orang                        */
/* ------------------------------------------------------------------ */

/** Rentang (waktu sumber) saat dua orang terlihat berdampingan: a = orang kiri (tampil di atas), b = kanan (di bawah). */
export interface SplitSeg { s: number; e: number; a: [number, number]; b: [number, number]; fh: number; fw?: number; pi?: number }

export function splitSegments(c: Clip): SplitSeg[] {
  if (!c.split || c.aspect !== '9:16' || c.fit !== 'fokus' || c.framing.status !== 'done' || !c.framing.boxes?.length) return [];
  const out: SplitSeg[] = [];
  for (const [pi, p] of partsOf(c).entries()) {
    const bx = boxesOfPart(c, pi).sort((x, y) => x.t - y.t);
    const cuts = keysOfPart(c, pi).filter((k) => k.cut && k.t > p.s + 0.05 && k.t < p.e).map((k) => k.t);
    let run: { t: number; a: number[]; b: number[] }[] = [];
    const flush = () => {
      if (run.length >= 2) {
        let s = Math.max(p.s, run[0].t - STEP / 2);
        let e = Math.min(p.e, run[run.length - 1].t + STEP / 2);
        // rapatkan ke titik pergantian kamera terdekat
        const near = (t: number) => cuts.find((k) => Math.abs(k - t) < 0.45);
        s = near(s) ?? (s - p.s < 0.4 ? p.s : s);
        e = near(e) ?? (p.e - e < 0.4 ? p.e : e);
        if (e - s >= 0.5) {
          const avg = (k: 'a' | 'b', i: number) => run.reduce((acc, r) => acc + r[k][i], 0) / run.length;
          out.push({ s, e, a: [avg('a', 0), avg('a', 1)], b: [avg('b', 0), avg('b', 1)], fh: Math.max(avg('a', 3), avg('b', 3)), fw: Math.max(avg('a', 2), avg('b', 2)), pi });
        }
      }
      run = [];
    };
    let lastT = -1;
    for (const b of bx) {
      const faces = b.f.filter((f) => f[2] >= 0.035).sort((x, y) => y[2] - x[2]).slice(0, 2);
      const two = faces.length === 2 && Math.abs(faces[0][0] - faces[1][0]) >= 0.2 && Math.min(faces[0][2], faces[1][2]) >= Math.max(faces[0][2], faces[1][2]) * 0.45;
      const crossesCut = run.length && cuts.some((k) => k > run[run.length - 1].t && k <= b.t);
      if (!two || (lastT >= 0 && b.t - lastT > 0.8) || crossesCut) flush();
      if (two) {
        const [l, r] = faces[0][0] < faces[1][0] ? [faces[0], faces[1]] : [faces[1], faces[0]];
        run.push({ t: b.t, a: l, b: r });
        lastT = b.t;
      }
    }
    flush();
  }
  // shot dua orang yang sangat pendek hanya dipakai kalau menempel ke shot dua orang lain (supaya tidak berkedip)
  const keep = out.map((g) => g.e - g.s >= 1.2);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < out.length; i++) {
      if (keep[i]) continue;
      const touch = (j: number) => j >= 0 && j < out.length && keep[j] && out[j].pi === out[i].pi && (Math.abs(out[j].e - out[i].s) < 0.1 || Math.abs(out[i].e - out[j].s) < 0.1);
      if (touch(i - 1) || touch(i + 1)) keep[i] = true;
    }
  }
  return out.filter((_, i) => keep[i]);
}

/** Ukuran potongan tiap setengah layar (relatif terhadap frame sumber). Setengah layar 9:16 = rasio 9:8. */
export function splitCrop(seg: SplitSeg, srcW: number, srcH: number): { cw: number; ch: number } {
  const halfAr = 9 / 8;
  let ch = clamp(seg.fh * 3.4, 0.42, 1);
  let cw = (ch * srcH * halfAr) / srcW;
  if (cw > 1) { cw = 1; ch = (srcW / halfAr) / srcH; }
  return { cw, ch };
}

/** Posisi kiri-atas potongan (0..1 frame sumber) untuk wajah di (fx, fy). */
export function splitPos(fx: number, fy: number, cw: number, ch: number): { x: number; y: number } {
  return { x: clamp(fx - cw / 2, 0, 1 - cw), y: clamp(fy - ch * 0.42, 0, 1 - ch) };
}

/** Rentang layar terbagi yang aktif di waktu sumber t, kalau ada. */
export function splitAt(segs: SplitSeg[], t: number): SplitSeg | null {
  return segs.find((g) => t >= g.s && t < g.e) ?? null;
}

/** Satu ukuran potongan untuk semua rentang layar terbagi di klip (ffmpeg butuh ukuran tetap). */
export function splitCropAll(segs: SplitSeg[], srcW: number, srcH: number): { cw: number; ch: number } {
  let { cw, ch } = splitCrop({ s: 0, e: 0, a: [0, 0], b: [0, 0], fh: Math.max(0, ...segs.map((g) => g.fh)) }, srcW, srcH);
  // tiap setengah layar hanya boleh berisi satu orang: potongan tidak boleh sampai ke bahu orang di sebelahnya
  const lim = Math.min(...segs.map((g) => 2 * (Math.abs(g.a[0] - g.b[0]) - 1.7 * (g.fw ?? g.fh * 0.5))));
  if (Number.isFinite(lim) && lim > 0.08 && cw > lim) {
    const k = lim / cw;
    cw *= k; ch *= k;
  }
  return { cw, ch };
}

/** Rentang layar terbagi dalam waktu hasil (detik). */
export function splitOutRanges(c: Clip, segs: SplitSeg[]): { s: number; e: number; seg: SplitSeg }[] {
  const speed = c.speed || 1;
  const out: { s: number; e: number; seg: SplitSeg }[] = [];
  for (const p of mappedParts(c)) {
    for (const g of segs) {
      if ((g.pi !== undefined && g.pi !== p.i) || g.e <= p.s || g.s >= p.e) continue;
      const s = (p.o + Math.max(0, g.s - p.s)) / speed;
      const e = (p.o + Math.min(p.e, g.e) - p.s) / speed;
      if (e - s > 0.2) out.push({ s, e, seg: g });
    }
  }
  return out;
}

/** Ekspresi ffmpeg posisi potongan (x atau y, piksel) untuk setengah layar atas ('a') atau bawah ('b'). */
export function splitExpr(c: Clip, segs: SplitSeg[], who: 'a' | 'b', axis: 'x' | 'y', srcW: number, srcH: number): string {
  const { cw, ch } = splitCropAll(segs, srcW, srcH);
  const rs = splitOutRanges(c, segs);
  if (!rs.length) return '0';
  const val = (g: SplitSeg) => { const f = g[who]; const p = splitPos(f[0], f[1], cw, ch); return axis === 'x' ? Math.round(p.x * srcW) : Math.round(p.y * srcH); };
  let expr = String(val(rs[rs.length - 1].seg));
  for (let i = rs.length - 2; i >= 0; i--) expr = `if(lt(t,${f4(rs[i].e)}),${val(rs[i].seg)},${expr})`;
  return expr;
}

/* ------------------------------------------------------------------ */
/* Shot tanpa orang                                                     */
/* ------------------------------------------------------------------ */

/** Rentang (waktu sumber) tanpa wajah sama sekali, minimal ±0,8 detik. */
export function emptyRanges(c: Clip): (Part & { pi: number })[] {
  if (c.framing.status !== 'done' || !c.framing.boxes?.length) return [];
  const out: (Part & { pi: number })[] = [];
  for (const [pi, p] of partsOf(c).entries()) {
    const bx = boxesOfPart(c, pi).sort((x, y) => x.t - y.t);
    const cuts = keysOfPart(c, pi).filter((k) => k.cut).map((k) => k.t);
    let run: FaceBoxes[] = [];
    const flush = () => {
      if (run.length >= 3) {
        let s = run[0].t - STEP / 2, e = run[run.length - 1].t + STEP / 2;
        const near = (t: number) => cuts.find((k) => Math.abs(k - t) < 0.45);
        s = near(s) ?? s; e = near(e) ?? e;
        if (s - p.s < 0.4) s = p.s;
        if (p.e - e < 0.4) e = p.e;
        s = Math.max(p.s, s); e = Math.min(p.e, e);
        if (e - s >= 0.8) out.push({ s, e, pi });
      }
      run = [];
    };
    for (const b of bx) {
      if (b.f.length === 0) run.push(b); else flush();
    }
    flush();
  }
  return out;
}

/** Buang shot tanpa orang dari klip. null kalau tidak ada yang dibuang atau sisanya terlalu sedikit. */
export function dropEmptyShots(c: Clip): Partial<Clip> | null {
  const empty = emptyRanges(c);
  if (!empty.length) return null;
  const parts = partsOf(c);
  const total = parts.reduce((a, p) => a + p.e - p.s, 0);
  const next: (Part & { from: number })[] = [];
  parts.forEach((p, pi) => {
    let pieces: Part[] = [{ s: p.s, e: p.e }];
    for (const r of empty.filter((x) => x.pi === pi)) {
      pieces = pieces.flatMap((q) => (r.e <= q.s || r.s >= q.e ? [q] : [{ s: q.s, e: r.s }, { s: r.e, e: q.e }]));
    }
    for (const q of pieces) if (q.e - q.s >= 0.5) next.push({ ...q, from: pi });
  });
  const left = next.reduce((a, p) => a + p.e - p.s, 0);
  if (!next.length || left < Math.max(3, total * 0.4) || total - left < 0.5) return null;
  // pindahkan data bingkai ke bagian baru supaya tidak perlu dianalisis ulang
  const idxOf = (t: number, from?: number) => next.findIndex((q) => (from === undefined || q.from === from) && t >= q.s - 0.05 && t < q.e + 0.05);
  const keys: FrameKey[] = [];
  next.forEach((q, ni) => {
    const ks = keysOfPart(c, q.from).filter((k) => k.t < q.e);
    // titik bingkai yang berlaku di awal potongan
    let first = ks.filter((k) => k.t <= q.s + 0.01).pop() ?? ks[0];
    if (first) { first = { ...first, t: q.s, cut: true, p: ni }; keys.push(first); }
    for (const k of ks) if (k.t > q.s + 0.01) keys.push({ ...k, p: ni });
  });
  const boxes = (c.framing.boxes ?? []).flatMap((b) => {
    const ni = idxOf(b.t, b.p);
    return ni >= 0 ? [{ ...b, p: ni }] : [];
  });
  const [first, ...rest] = next;
  const patched = { ...c, start: first.s, end: first.e, extra: rest.map(({ s, e }) => ({ s, e })) };
  return {
    start: first.s, end: first.e, extra: patched.extra,
    framing: { status: 'done', keys, boxes, sig: framingSig(patched) },
    emptyOrig: { start: c.start, end: c.end, extra: c.extra },
  };
}
