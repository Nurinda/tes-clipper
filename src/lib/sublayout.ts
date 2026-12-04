import type { FontKey, Placement, SubLine, SubStyleName } from '../types';
import { clamp } from './utils';

/**
 * Tata letak subtitle gaya "dinamis" dan "caption".
 * Lebar kata diukur dengan kanvas memakai font yang sama dengan hasil render,
 * jadi posisi di pratinjau dan di video hasil ekspor sama.
 */

export const FONT_CSS: Record<FontKey, { family: string; weight: number }> = {
  geist: { family: 'ClipGeist', weight: 800 },
  funnel: { family: 'ClipFunnel', weight: 600 },
  montserrat: { family: 'ClipMontserrat', weight: 800 },
  poppins: { family: 'ClipPoppins', weight: 700 },
  bebas: { family: 'ClipBebas', weight: 400 },
};

let ctx: CanvasRenderingContext2D | null = null;
const cache = new Map<string, number>();
/** Lebar teks dalam satuan em (ukuran huruf = 1). */
export function measureEm(text: string, font: FontKey): number {
  const key = font + '|' + text;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  const f = FONT_CSS[font];
  let w: number;
  if (ctx) {
    ctx.font = `${f.weight} 100px ${f.family}, sans-serif`;
    w = ctx.measureText(text).width / 100;
  } else {
    w = text.length * 0.68;
  }
  if (cache.size > 4000) cache.clear();
  cache.set(key, w);
  return w;
}

let fontsReady: Promise<unknown> | null = null;
/** Muat font subtitle sebelum mengukur (hasil ukur sebelum font siap akan salah). */
export function loadSubFonts(): Promise<unknown> {
  if (!fontsReady) {
    fontsReady = Promise.all(
      (Object.keys(FONT_CSS) as FontKey[]).map((k) => document.fonts.load(`${FONT_CSS[k].weight} 40px ${FONT_CSS[k].family}`)),
    ).then(() => cache.clear()).catch(() => undefined);
  }
  return fontsReady;
}

export interface LWord {
  w: string;
  /** muncul (detik, waktu hasil) */
  s: number;
  e: number;
  /** titik tengah kata (piksel) */
  cx: number;
  cy: number;
  width: number;
  em: number;
  hl: boolean;
  /** waktu kata diucapkan (detik hasil), dipakai gaya 'sorot' untuk menggeser kotak sorotan */
  ts: number;
  te: number;
}

/** Gaya dengan satu baris kecil di sepertiga bawah (caption dan sorot). */
export const isBoxed = (style: SubStyleName) => style === 'caption' || style === 'sorot';
export interface LBlock { words: LWord[]; place: Exclude<Placement, 'auto'>; s: number; e: number }

export interface LayoutOpts {
  W: number;
  H: number;
  style: SubStyleName;
  font: FontKey;
  size: number;      // persen dari lebar video
  uppercase: boolean;
  place: Exclude<Placement, 'auto'>;
  index: number;     // urutan baris, untuk variasi posisi
  safeTop?: number;  // 0..1
  safeBottom?: number;
  safeRight?: number;
}

interface Region { x0: number; x1: number; yc: number; align: 'left' | 'center'; maxChars: number }

function regionOf(o: LayoutOpts): Region {
  const sideY = [0.38, 0.47, 0.56][o.index % 3];
  const r = Math.min(0.93, o.safeRight ?? 0.93);
  const top = o.safeTop ?? 0.1;
  if (isBoxed(o.style)) {
    const yc = o.place === 'atas' ? top + 0.06 : o.place === 'tengah' ? 0.5 : 0.755;
    return { x0: 0.07, x1: 0.93, yc, align: 'center', maxChars: 28 };
  }
  switch (o.place) {
    case 'kiri': return { x0: 0.07, x1: 0.5, yc: sideY, align: 'left', maxChars: 11 };
    case 'kanan': return { x0: 0.5, x1: r, yc: sideY, align: 'center', maxChars: 11 };
    case 'atas': return { x0: 0.1, x1: Math.min(0.9, r + 0.03), yc: top + 0.12, align: 'center', maxChars: 15 };
    case 'tengah': return { x0: 0.1, x1: 0.9, yc: 0.5, align: 'center', maxChars: 15 };
    default: return { x0: 0.08, x1: 0.92, yc: 0.7, align: 'center', maxChars: 15 };
  }
}

/** Kata kunci untuk disorot di gaya caption: kata terpanjang (minimal 4 huruf). */
function keywordIndex(words: string[]): number {
  let best = -1, bl = 3;
  words.forEach((w, i) => { const l = w.replace(/[^\p{L}\p{N}]/gu, '').length; if (l > bl) { bl = l; best = i; } });
  return best;
}

export function layoutLine(line: SubLine, o: LayoutOpts): LBlock {
  const reg = regionOf(o);
  const W = o.W, H = o.H;
  const src = line.words?.length ? line.words : [{ w: line.text, s: line.s, e: line.e }];
  const words = src
    .flatMap((w) => w.w.split(/\s+/).filter(Boolean).map((t) => ({ ...w, w: o.uppercase ? t.toLocaleUpperCase('id-ID') : t })));
  if (!words.length) return { words: [], place: o.place, s: line.s, e: line.e };

  // susun baris berdasarkan jumlah huruf
  const rows: (typeof words)[] = [];
  let cur: typeof words = [];
  let chars = 0;
  for (const w of words) {
    const add = (cur.length ? 1 : 0) + w.w.length;
    if (cur.length && chars + add > reg.maxChars) { rows.push(cur); cur = []; chars = 0; }
    cur.push(w);
    chars += cur.length > 1 ? add : w.w.length;
  }
  if (cur.length) rows.push(cur);
  if (isBoxed(o.style) && rows.length > 2) {
    // caption maksimal dua baris: gabungkan sisanya
    const rest = rows.splice(1).flat();
    rows.push(rest);
  }

  const regionW = (reg.x1 - reg.x0) * W;
  const base = (W * o.size) / 100;
  const space = (r: number) => measureEm(' ', o.font) * r;
  // gaya sorot: jarak antar kata lebih lega supaya kotak sorotan tidak menempel ke kata sebelahnya
  const spF = o.style === 'sorot' ? 2.2 : 1;
  const rowEmWidth = (r: typeof words) => r.reduce((a, w) => a + measureEm(w.w, o.font), 0) + space(spF) * (r.length - 1);

  let ems: number[];
  if (isBoxed(o.style)) {
    const em = base * 0.81;
    ems = rows.map((r) => Math.min(em, regionW / rowEmWidth(r)));
  } else {
    // makin pendek kalimatnya makin besar hurufnya, tapi tetap dalam batas
    const cap = base * 2.3;
    ems = rows.map((r) => Math.min(cap, regionW / rowEmWidth(r)));
    const mn = Math.min(...ems);
    ems = ems.map((e) => Math.min(e, mn * 1.6));
  }

  const gap = o.style === 'caption' ? 1.18 : o.style === 'sorot' ? 1.3 : 1.04;
  const heights = ems.map((e) => e * gap);
  const blockH = heights.reduce((a, b) => a + b, 0);
  const top = clamp(reg.yc * H - blockH / 2, (o.safeTop ?? 0.1) * H, (o.safeBottom ?? 0.88) * H - blockH);

  const kw = o.style === 'caption' ? keywordIndex(words.map((w) => w.w)) : -1;
  const out: LWord[] = [];
  let y = top;
  let wi = 0;
  rows.forEach((r, ri) => {
    const em = ems[ri];
    const rw = rowEmWidth(r) * em;
    let x = reg.align === 'left' ? reg.x0 * W : (reg.x0 * W + reg.x1 * W) / 2 - rw / 2;
    for (const w of r) {
      const ww = measureEm(w.w, o.font) * em;
      out.push({
        w: w.w,
        s: isBoxed(o.style) ? line.s : clamp(w.s, line.s, line.e),
        e: line.e,
        cx: x + ww / 2,
        cy: y + heights[ri] / 2,
        width: ww,
        em,
        hl: wi === kw,
        ts: clamp(w.s, line.s, line.e),
        te: clamp(w.e, line.s, line.e),
      });
      x += ww + space(em) * spF;
      wi++;
    }
    y += heights[ri];
  });
  return { words: out, place: o.place, s: line.s, e: line.e };
}

/** Pilih tempat subtitle: di sisi yang kosong dari wajah narasumber, dan berganti-ganti supaya tidak monoton. */
export function autoPlace(face: { x: number; y: number } | null, index: number, style: SubStyleName, fallback: Exclude<Placement, 'auto'> = 'bawah'): Exclude<Placement, 'auto'> {
  if (isBoxed(style)) return 'bawah';
  if (!face) return index % 4 === 3 ? 'atas' : fallback;
  if (face.x > 0.6) return 'kiri';
  if (face.x < 0.4) return 'kanan';
  // narasumber di tengah: bergantian di atas kepala dan di bawah wajah (di depan badan), tidak pernah menutupi wajah
  return index % 2 === 0 ? 'atas' : 'bawah';
}

/** Seberapa luas blok subtitle menimpa kotak wajah (0 = tidak menutupi). rects dalam 0..1 bingkai. */
export function blockOverlap(b: LBlock, rects: { x0: number; y0: number; x1: number; y1: number }[], W: number, H: number): number {
  let sum = 0;
  for (const w of b.words) {
    const pad = w.em * 0.12;
    const x0 = (w.cx - w.width / 2 - pad) / W, x1 = (w.cx + w.width / 2 + pad) / W;
    const y0 = (w.cy - w.em * 0.55) / H, y1 = (w.cy + w.em * 0.55) / H;
    for (const r of rects) {
      const ox = Math.min(x1, r.x1) - Math.max(x0, r.x0);
      const oy = Math.min(y1, r.y1) - Math.max(y0, r.y0);
      if (ox > 0 && oy > 0) sum += ox * oy;
    }
  }
  return sum;
}
