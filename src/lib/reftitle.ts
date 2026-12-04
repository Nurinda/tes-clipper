import type { FontKey } from '../types';
import { measureEm } from './sublayout';

/**
 * Judul gaya video referensi kumparanTEKNO: teks putih huruf biasa (bukan kapital semua), rata tengah,
 * maksimal 3 baris, dengan satu frasa kunci di atas kotak biru keabuan (#9CACBC).
 * Dipakai oleh judul hook "Referensi" di video dan template sampul "Referensi".
 *
 * Frasa yang disorot ditandai dengan bintang, misalnya: "Urgent lembaga PDP dibentuk buat lindungi *data warga* yang bocor".
 * Tanpa tanda bintang, kata terpanjang yang disorot otomatis.
 */

export interface MarkedWord { w: string; hl: boolean }

/** Pecah teks jadi kata, tandai kata di dalam *...* sebagai sorotan. */
export function parseMarked(text: string, auto = true): MarkedWord[] {
  const out: MarkedWord[] = [];
  let inside = false;
  let marked = false;
  for (const tok of text.split(/\s+/).filter(Boolean)) {
    let w = tok;
    let hl = inside;
    if (w.startsWith('*')) { inside = true; hl = true; w = w.slice(1); marked = true; }
    if (w.endsWith('*')) { inside = false; w = w.slice(0, -1); marked = true; }
    w = w.replace(/\*/g, '');
    if (w) out.push({ w, hl });
  }
  if (!marked && auto && out.length > 2) {
    let best = -1, bl = 3;
    out.forEach((x, i) => { const l = x.w.replace(/[^\p{L}\p{N}]/gu, '').length; if (l > bl) { bl = l; best = i; } });
    if (best >= 0) out[best].hl = true;
  }
  return out;
}

/** Teks tanpa tanda bintang (untuk gaya lain yang tidak memakai sorotan). */
export const stripMarks = (text: string) => text.replace(/\*/g, '').replace(/\s+/g, ' ').trim();

export interface RefWord { w: string; cx: number; width: number; hl: boolean }
export interface RefRow { cy: number; words: RefWord[] }
/** Kotak sorotan: satu kotak per baris untuk kata-kata sorotan yang bersebelahan. */
export interface RefRun { x0: number; x1: number; cy: number }
export interface RefTitle { fs: number; lh: number; rows: RefRow[]; runs: RefRun[]; top: number; bottom: number; font: FontKey }

/**
 * Tata letak judul referensi di bingkai W×H (piksel).
 * fs: ukuran huruf awal, mengecil sampai muat di maxLines baris. cy: titik tengah blok (0..1 tinggi).
 */
export function layoutRefTitle(text: string, font: FontKey, W: number, H: number, o: { fs: number; maxW: number; cy: number; maxLines?: number; minFs?: number }): RefTitle {
  const words = parseMarked(text);
  const maxLines = o.maxLines ?? 3;
  let fs = o.fs;
  let rows: MarkedWord[][] = [];
  // jarak antar kata sedikit lebih lega dari spasi bawaan font, seperti judul di video referensi
  const sp = measureEm(' ', font) * 1.3;
  const rowW = (r: MarkedWord[]) => r.reduce((a, w) => a + measureEm(w.w, font), 0) + sp * Math.max(0, r.length - 1);
  for (let k = 0; k < 12; k++) {
    rows = [];
    let cur: MarkedWord[] = [];
    for (const w of words) {
      if (cur.length && rowW([...cur, w]) * fs > o.maxW) { rows.push(cur); cur = []; }
      cur.push(w);
    }
    if (cur.length) rows.push(cur);
    const tooWide = rows.some((r) => rowW(r) * fs > o.maxW);
    if ((rows.length <= maxLines && !tooWide) || fs <= (o.minFs ?? W * 0.03)) break;
    fs *= 0.92;
  }
  const lh = fs * 1.12;
  const blockH = lh * rows.length;
  const top = o.cy * H - blockH / 2;
  const outRows: RefRow[] = [];
  const runs: RefRun[] = [];
  const padX = fs * 0.12;
  rows.forEach((r, ri) => {
    const rw = rowW(r) * fs;
    let x = W / 2 - rw / 2;
    const cy = top + lh * (ri + 0.5);
    const ws: RefWord[] = [];
    let run: RefRun | null = null;
    for (const w of r) {
      const ww = measureEm(w.w, font) * fs;
      ws.push({ w: w.w, cx: x + ww / 2, width: ww, hl: w.hl });
      if (w.hl) {
        if (run) run.x1 = x + ww + padX;
        else run = { x0: x - padX, x1: x + ww + padX, cy };
      } else if (run) { runs.push(run); run = null; }
      x += ww + sp * fs;
    }
    if (run) runs.push(run);
    outRows.push({ cy, words: ws });
  });
  return { fs, lh, rows: outRows, runs, top, bottom: top + blockH, font };
}

/** Warna sorotan referensi (warna primer kumparanTEKNO). */
export const REF_ACCENT = '#9CACBC';
