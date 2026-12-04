import type { Clip, CoverSettings } from '../types';
import { DEFAULT_COVER } from './clipDefaults';
import { clamp } from './utils';
import { layoutRefTitle } from './reftitle';
import { loadSubFonts } from './sublayout';
import { asset, CHANNELS } from './channels';

/** Pengaturan sampul. Satu-satunya desain sampul adalah gaya referensi. */
export const coverOf = (c: Clip): CoverSettings => ({ ...DEFAULT_COVER, ...(c.cover || {}), template: 'referensi' });

export function coverText(c: Clip): string {
  const cv = coverOf(c);
  const raw = (cv.text ?? (c.hook || c.title) ?? '').trim();
  if (cv.text !== null) return raw;
  // judul referensi muat sampai 3 baris (sekitar 12 kata)
  const words = raw.split(/\s+/);
  return words.length > 12 ? words.slice(0, 12).join(' ') + '…' : raw;
}

/* ---------- akses video (satu elemen, satu antrean) ---------- */

let cur: { file: File; video: HTMLVideoElement; url: string; ready: Promise<void> } | null = null;
let queue: Promise<unknown> = Promise.resolve();
function task<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn);
  queue = p.catch(() => undefined);
  return p;
}

async function getVideo(file: File): Promise<HTMLVideoElement> {
  if (cur && cur.file === file) { await cur.ready; return cur.video; }
  if (cur) URL.revokeObjectURL(cur.url);
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.src = url;
  const ready = new Promise<void>((res, rej) => {
    v.onloadeddata = () => res();
    v.onerror = () => rej(new Error('Video tidak bisa dibaca untuk membuat sampul.'));
  });
  cur = { file, video: v, url, ready };
  await ready;
  return v;
}

function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((res) => {
    if (Math.abs(v.currentTime - t) < 0.02 && v.readyState >= 2) { res(); return; }
    const done = () => { v.removeEventListener('seeked', done); clearTimeout(to); res(); };
    const to = setTimeout(done, 6000);
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}

const frames = new Map<string, HTMLCanvasElement>();
function remember(key: string, c: HTMLCanvasElement) {
  frames.set(key, c);
  if (frames.size > 60) frames.delete(frames.keys().next().value as string);
}

/** Ambil satu frame video sebagai kanvas (lebar maksimal maxW). */
export function getFrame(file: File, t: number, maxW = 1280): Promise<HTMLCanvasElement> {
  const key = `${file.name}|${file.size}|${t.toFixed(2)}|${maxW}`;
  const hit = frames.get(key);
  if (hit) return Promise.resolve(hit);
  return task(async () => {
    const v = await getVideo(file);
    await seekTo(v, clamp(t, 0, Math.max(0, v.duration - 0.05)));
    const k = Math.min(1, maxW / v.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    remember(key, c);
    return c;
  });
}

/* ---------- penilaian frame ---------- */

interface Face { x: number; y: number; area: number }
let fd: { detect: (c: HTMLCanvasElement) => Promise<{ boundingBox: DOMRectReadOnly }[]> } | null | undefined;

async function detectFace(c: HTMLCanvasElement): Promise<Face | null> {
  if (fd === undefined) {
    const FD = (window as unknown as { FaceDetector?: new (o: object) => NonNullable<typeof fd> }).FaceDetector;
    try { fd = FD ? new FD({ fastMode: true, maxDetectedFaces: 3 }) : null; } catch { fd = null; }
  }
  if (!fd) return null;
  try {
    const found = await fd.detect(c);
    if (!found.length) return null;
    const b = found.sort((a, z) => z.boundingBox.width * z.boundingBox.height - a.boundingBox.width * a.boundingBox.height)[0].boundingBox;
    return { x: (b.x + b.width / 2) / c.width, y: (b.y + b.height / 2) / c.height, area: (b.width * b.height) / (c.width * c.height) };
  } catch { return null; }
}

function scoreCanvas(src: HTMLCanvasElement): number {
  const w = 96, h = Math.max(24, Math.round((96 * src.height) / src.width));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  let sum = 0, colorful = 0;
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
    g[i] = 0.299 * r + 0.587 * gg + 0.114 * b;
    sum += g[i];
    colorful += Math.abs(r - gg) + Math.abs(0.5 * (r + gg) - b);
  }
  const mean = sum / (w * h);
  let varSum = 0;
  for (let i = 0; i < g.length; i++) varSum += (g[i] - mean) ** 2;
  const std = Math.sqrt(varSum / g.length);
  let lap = 0, n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      lap += l * l; n++;
    }
  }
  const sharp = Math.min(1, Math.log1p(lap / n) / Math.log1p(900));
  const bright = 1 - Math.min(1, Math.abs(mean / 255 - 0.5) / 0.5);
  const contrast = Math.min(1, std / 70);
  const color = Math.min(1, colorful / (w * h) / 60);
  let score = 0.4 * sharp + 0.2 * bright + 0.2 * contrast + 0.2 * color;
  if (mean < 28) score *= 0.3; // hampir gelap
  return score;
}

export interface Candidate { t: number; score: number; fx: number | null; fy: number | null; thumb: string }

/** Ambil beberapa frame dari klip, nilai, lalu urutkan dari yang terbaik. */
export async function pickCandidates(file: File, clip: Clip, n = 10): Promise<Candidate[]> {
  const dur = clip.end - clip.start;
  const out: Candidate[] = [];
  for (let i = 0; i < n; i++) {
    const t = clip.start + dur * (0.06 + (0.88 * i) / Math.max(1, n - 1));
    const fr = await getFrame(file, t, 640);
    let score = scoreCanvas(fr);
    const face = await detectFace(fr);
    if (face) score += 0.2 + Math.min(0.15, face.area * 2);
    const tc = document.createElement('canvas');
    tc.width = 160; tc.height = Math.round((160 * fr.height) / fr.width);
    tc.getContext('2d')!.drawImage(fr, 0, 0, tc.width, tc.height);
    out.push({ t, score, fx: face ? face.x : null, fy: face ? face.y : null, thumb: tc.toDataURL('image/jpeg', 0.7) });
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ---------- menggambar sampul ---------- */

let fontsReady: Promise<unknown> | null = null;
export function ensureFonts() {
  if (!fontsReady) fontsReady = Promise.all([document.fonts.load("800 40px ClipMontserrat"), document.fonts.load("600 40px ClipFunnel"), document.fonts.load("800 40px ClipGeist"), loadSubFonts()]).catch(() => undefined);
  return fontsReady;
}

let logoImg: Promise<HTMLImageElement | null> | null = null;
export function getLogo(): Promise<HTMLImageElement | null> {
  if (!logoImg) {
    logoImg = new Promise((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = `${import.meta.env.BASE_URL}wm-kumparan-putih.png`;
    });
  }
  return logoImg;
}

const chLogos = new Map<string, Promise<HTMLImageElement | null>>();
/** Logo channel (misalnya kumparanTEKNO bertumpuk) untuk sampul gaya referensi. */
export function getChannelLogo(path: string): Promise<HTMLImageElement | null> {
  let p = chLogos.get(path);
  if (!p) {
    p = new Promise((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = asset(path);
    });
    chLogos.set(path, p);
  }
  return p;
}

/** Logo yang dipakai sampul klip ini. */
export function coverLogo(clip: Clip): Promise<HTMLImageElement | null> {
  return clip.channel ? getChannelLogo(CHANNELS[clip.channel].logo) : getLogo();
}

export function drawCover(
  ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, clip: Clip, W: number, H: number, logo: HTMLImageElement | null,
) {
  const cv = coverOf(clip);
  const sw = src.width, sh = src.height;
  let cw = sw, ch = sh;
  if (sw / sh > W / H) cw = sh * (W / H); else ch = sw / (W / H);
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  // gelap sinematik seperti video referensi
  ctx.filter = 'brightness(0.86) contrast(1.16) saturate(0.88)';
  ctx.drawImage(src, (sw - cw) * cv.focusX, (sh - ch) * cv.focusY, cw, ch, 0, 0, W, H);
  ctx.filter = 'none';
  ctx.restore();
  drawReferensi(ctx, clip, W, H, coverText(clip), logo);
}

/**
 * Sampul gaya video referensi kumparanTEKNO: gambar gelap sinematik dengan vinyet, judul putih huruf biasa rata tengah
 * di bawah wajah (sekitar 2/3 tinggi), frasa kunci di atas kotak biru keabuan, logo channel di kanan atas,
 * dan kredit aset tegak di tepi kiri.
 */
function drawReferensi(ctx: CanvasRenderingContext2D, clip: Clip, W: number, H: number, text: string, logo: HTMLImageElement | null) {
  const cv = coverOf(clip);
  const vertical = H >= W;
  const ch = clip.channel ? CHANNELS[clip.channel] : null;

  // vinyet gelap di tepi + sedikit gelap di bawah supaya judul terbaca
  const vg = ctx.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.25, W / 2, H * 0.5, Math.max(W, H) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  const bg = ctx.createLinearGradient(0, H * 0.5, 0, H);
  bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(1, 'rgba(0,0,0,.35)');
  ctx.fillStyle = bg; ctx.fillRect(0, H * 0.5, W, H * 0.5);

  if (text) {
    const R = layoutRefTitle(text, 'funnel', W, H, {
      fs: W * (vertical ? 0.064 : 0.042) * cv.textSize, maxW: W * (vertical ? 0.84 : 0.7), cy: vertical ? 0.665 : 0.7, minFs: W * 0.025,
    });
    ctx.fillStyle = hexA(cv.accent, 0.82);
    for (const r of R.runs) ctx.fillRect(r.x0, r.cy - (R.lh * 0.98) / 2, r.x1 - r.x0, R.lh * 0.98);
    ctx.font = `600 ${R.fs}px ClipFunnel, 'Nunito Variable', sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = R.fs * 0.12; ctx.shadowOffsetY = R.fs * 0.04;
    ctx.fillStyle = cv.color;
    // sedikit turun supaya huruf kecil tampak di tengah kotak (baseline 'middle' memakai em box)
    for (const row of R.rows) for (const w of row.words) ctx.fillText(w.w, w.cx, row.cy + R.fs * 0.04);
    ctx.restore();
  }

  if (cv.logo && logo) {
    const lw = W * (ch ? ch.logoSize : 18) / 100;
    const lh = (lw * logo.height) / logo.width;
    const x = W - lw - W * (ch ? ch.logoInset[0] : 5) / 100;
    const y = vertical ? H * (ch ? ch.logoInset[1] : 6) / 100 : W * 0.04;
    ctx.save();
    ctx.globalAlpha = ch ? ch.logoOpacity : 0.9;
    ctx.drawImage(logo, x, y, lw, lh);
    ctx.restore();
  }

  if (cv.credit ?? true) {
    const credit = ch?.credit ?? 'Aset: kumparan Video';
    ctx.save();
    ctx.translate(W * 0.03, H * 0.47);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `800 ${W * 0.016}px ClipGeist, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.fillText(credit, 0, 0);
    ctx.restore();
  }
}

function hexA(hex: string, a: number): string {
  const m = hex.replace('#', '');
  const n = parseInt(m.length === 3 ? m.split('').map((x) => x + x).join('') : m.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Pilih frame terbaik kalau belum dipilih, lalu kembalikan waktu dan fokusnya. */
export async function resolveCover(file: File, clip: Clip): Promise<CoverSettings> {
  const cv = coverOf(clip);
  if (cv.time !== null) return cv;
  const best = (await pickCandidates(file, clip, 8))[0];
  if (!best) return { ...cv, time: clip.start + (clip.end - clip.start) * 0.25 };
  return { ...cv, time: best.t, focusX: best.fx ?? cv.focusX, focusY: best.fy !== null ? clamp(best.fy, 0, 1) : cv.focusY };
}

export async function renderCoverBlob(file: File, clip: Clip, W: number, H: number, type: 'image/jpeg' | 'image/png' = 'image/jpeg'): Promise<Blob> {
  const cv = await resolveCover(file, clip);
  const full = { ...clip, cover: cv };
  const [src, logo] = await Promise.all([getFrame(file, cv.time!, 1920), coverLogo(full), ensureFonts()]);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  drawCover(c.getContext('2d')!, src, full, W, H, logo);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Gagal membuat sampul'))), type, 0.92));
}

const thumbs = new Map<string, string>();
/** Gambar sampul kecil untuk daftar klip. */
export async function coverDataUrl(file: File, clip: Clip, width: number, aspect: number): Promise<string> {
  const cv = coverOf(clip);
  const t = cv.time ?? clip.start + (clip.end - clip.start) * 0.25;
  const key = `${file.name}|${file.size}|${width}|${t.toFixed(2)}|${JSON.stringify(cv)}|${coverText(clip)}|${aspect.toFixed(3)}`;
  const hit = thumbs.get(key);
  if (hit) return hit;
  const [src, logo] = await Promise.all([getFrame(file, t, 640), coverLogo(clip), ensureFonts()]);
  const W = width * 3, H = Math.round(W / aspect);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  drawCover(c.getContext('2d')!, src, clip, W, H, logo);
  const url = c.toDataURL('image/jpeg', 0.7);
  thumbs.set(key, url);
  if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value as string);
  return url;
}
