import type { Clip, FontKey, Part, Placement, SubLine, SubSettings, Transcript, Word, TextOverlay } from '../types';
import { clamp, hexToAss, pad, uid } from './utils';
import { mappedParts, partsOf, outDuration, outToSrc } from './segments';
import { autoPlace, blockOverlap, isBoxed, layoutLine, measureEm, type LBlock } from './sublayout';
import { layoutRefTitle, REF_ACCENT, stripMarks, type RefTitle } from './reftitle';
import { CHANNELS } from './channels';
import { faceInFrame, faceRectsInFrame, splitAt, splitSegments, type Rect } from './framing';

/** Bagi teks jadi kata-kata dengan waktu yang dibagi rata. */
export function distributeWords(text: string, s: number, e: number): Word[] {
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const step = (e - s) / parts.length;
  return parts.map((w, i) => ({ w, s: s + i * step, e: s + (i + 1) * step }));
}

/** Susun baris subtitle dari kata-kata transkrip di rentang [start, end]. */
export function buildSubLines(tr: Transcript | null, start: number, end: number, maxWords: number): SubLine[] {
  if (!tr) return [];
  let words = tr.words.filter((w) => w.e > start && w.s < end);
  if (!words.length) {
    // tidak ada timestamp per kata: bagi rata dari segmen
    words = tr.segments
      .filter((s) => s.e > start && s.s < end)
      .flatMap((s) => distributeWords(s.text, s.s, s.e));
  }
  const lines: SubLine[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    lines.push({
      id: uid(),
      s: cur[0].s,
      e: cur[cur.length - 1].e,
      text: cur.map((w) => w.w).join(' '),
      words: cur,
    });
    cur = [];
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev && w.s - prev.e > 0.7) flush();
    cur.push(w);
    const endsSentence = /[.!?…]$/.test(w.w);
    if (cur.length >= maxWords || endsSentence) flush();
  }
  flush();
  // tahan tiap baris tampil sampai baris berikutnya muncul (maks 0,35 dtk), supaya tidak berkedip
  for (let i = 0; i < lines.length - 1; i++) {
    const gap = lines[i + 1].s - lines[i].e;
    if (gap > 0 && gap < 0.35) lines[i].e = lines[i + 1].s;
  }
  return lines;
}

/** Baris subtitle untuk semua bagian klip. */
export function buildPartsLines(tr: Transcript | null, parts: Part[], maxWords: number): SubLine[] {
  return parts.flatMap((p) => buildSubLines(tr, p.s, p.e, maxWords));
}

export function regenSubs(tr: Transcript | null, clip: Clip): SubSettings {
  return {
    ...clip.subs,
    lines: buildPartsLines(tr, partsOf(clip), clip.subs.maxWords),
    genStart: clip.start,
    genEnd: clip.end,
    edited: false,
  };
}

/** Samakan subtitle dengan rentang klip yang baru. Baris yang sudah disunting tetap dipertahankan,
 *  bagian baru diisi dari transkrip. */
export function syncSubs(tr: Transcript | null, clip: Clip): SubSettings {
  if (!tr) return clip.subs;
  if (!clip.subs.edited || !clip.subs.lines.length) return { ...regenSubs(tr, clip), enabled: clip.subs.enabled || !clip.subs.lines.length };
  const parts = partsOf(clip);
  const gen = buildPartsLines(tr, parts, clip.subs.maxWords);
  const keep = clip.subs.lines;
  const add = gen.filter((g) => !keep.some((l) => l.s < g.e - 0.05 && l.e > g.s + 0.05));
  return { ...clip.subs, lines: [...keep, ...add].sort((a, b) => a.s - b.s), genStart: clip.start, genEnd: clip.end };
}

export function updateLineText(line: SubLine, text: string): SubLine {
  const toks = text.split(/\s+/).filter(Boolean);
  // jumlah kata sama (koreksi salah ketik): pertahankan waktu tiap kata dari transkrip
  if (line.words && line.words.length === toks.length) return { ...line, text, words: line.words.map((w, i) => ({ ...w, w: toks[i] })) };
  return { ...line, text, words: distributeWords(text, line.s, line.e) };
}

/** Ganti satu kata (tanpa membedakan huruf besar/kecil) di semua baris, waktu kata tetap. */
export function replaceWordEverywhere(lines: SubLine[], from: string, to: string): { lines: SubLine[]; count: number } {
  const norm = (x: string) => x.toLocaleLowerCase('id-ID').replace(/[^\p{L}\p{N}]/gu, '');
  const f = norm(from);
  if (!f || !to.trim()) return { lines, count: 0 };
  let count = 0;
  const fix = (w: string) => {
    if (norm(w) !== f) return w;
    count++;
    const m = w.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);
    return m ? m[1] + to.trim() + m[3] : to.trim();
  };
  const out = lines.map((l) => {
    const words = l.words?.map((w) => ({ ...w, w: fix(w.w) }));
    const text = words?.length ? words.map((w) => w.w).join(' ') : l.text.split(/(\s+)/).map((t) => (/\s/.test(t) ? t : fix(t))).join('');
    return { ...l, text, words };
  });
  return { lines: out, count };
}

function srtTime(t: number): string {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const ms = Math.round((t - Math.floor(t)) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms === 1000 ? 999 : ms, 3)}`;
}

/** Baris subtitle yang jatuh di dalam klip, dengan waktu relatif terhadap awal hasil (sudah memperhitungkan bagian lompat dan kecepatan). */
export function clipLines(clip: Clip): (SubLine & { src: number })[] {
  const speed = clip.speed || 1;
  const total = outDuration(clip);
  const out: (SubLine & { src: number })[] = [];
  for (const p of mappedParts(clip)) {
    const map = (t: number) => clamp((p.o + (t - p.s)) / speed, 0, total);
    for (const l of clip.subs.lines) {
      if (l.e <= p.s || l.s >= p.e) continue;
      const s = map(Math.max(l.s, p.s));
      const e = map(Math.min(l.e, p.e));
      if (e - s < 0.05) continue;
      const words = l.words?.filter((w) => w.e > p.s && w.s < p.e).map((w) => ({ w: w.w, s: map(Math.max(w.s, p.s)), e: map(Math.min(w.e, p.e)) }));
      const inside = l.s >= p.s && l.e <= p.e;
      out.push({
        ...l,
        id: `${l.id}-${p.i}`,
        s, e,
        text: inside || !words?.length ? l.text : words.map((w) => w.w).join(' '),
        words,
        src: (Math.max(l.s, p.s) + Math.min(l.e, p.e)) / 2,
      });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

export const isDynamic = (clip: Clip) => clip.subs.style === 'dinamis' || clip.subs.style === 'caption' || clip.subs.style === 'sorot';

/** Baris yang benar-benar tampil: kalau "sembunyikan subtitle saat judul" aktif, baris di bawah judul hook dibuang/dipotong. */
export function shownLines(clip: Clip): (SubLine & { src: number })[] {
  const all = clipLines(clip);
  if (!hookOn(clip) || !clip.hookHideSubs) return all;
  const end = hookDurOf(clip);
  const out: (SubLine & { src: number })[] = [];
  for (const l of all) {
    if (l.s >= end) { out.push(l); continue; }
    if (l.e - end < 0.3) continue;
    out.push({ ...l, s: end, words: l.words?.filter((w) => w.e > end).map((w) => ({ ...w, s: Math.max(w.s, end) })) });
  }
  return out;
}

/** Tata letak semua baris subtitle gaya dinamis/caption untuk ukuran bingkai W×H. */
export function layoutClip(clip: Clip, W: number, H: number, srcW: number, srcH: number): LBlock[] {
  const sub = clip.subs;
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const safe = ch?.safe;
  const vertical = H > W;
  const PLACES: Exclude<Placement, 'auto'>[] = isBoxed(sub.style) ? ['bawah', 'atas', 'tengah'] : ['atas', 'bawah', 'kiri', 'kanan', 'tengah'];
  const segs = splitSegments(clip);
  // area judul hook di 3 detik awal ikut dihindari
  const hookRect: Rect | null = hookOn(clip) ? hookBox(clip, W, H) : null;
  const hookEnd = hookDurOf(clip);
  return shownLines(clip).map((l, i) => {
    const want = l.place && l.place !== 'auto' ? l.place : sub.placement;
    const opts = (place: Exclude<Placement, 'auto'>, index: number) => ({
      W, H, style: sub.style, font: sub.font, size: sub.size, uppercase: sub.uppercase, place, index,
      safeTop: safe?.top ?? 0.1, safeBottom: safe?.bottom ?? 0.88, safeRight: vertical ? safe?.right : undefined,
    });
    if (want && want !== 'auto') return layoutLine(l, opts(want, i));
    // layar terbagi dua: subtitle di garis tengah, di antara dua wajah
    if (segs.length && splitAt(segs, l.src)) return layoutLine(l, opts('tengah', i));

    const face = faceInFrame(clip, l.src, srcW, srcH);
    const pref = autoPlace(face, i, sub.style, 'bawah');
    // semua wajah yang terlihat selama baris ini tampil (awal, tengah, akhir)
    const rects: Rect[] = [];
    let known = false;
    for (const tau of [l.s + 0.05, (l.s + l.e) / 2, Math.max(l.s, l.e - 0.05)]) {
      const r = faceRectsInFrame(clip, outToSrc(clip, tau), tau, srcW, srcH);
      if (r) { known = true; rects.push(...r); }
    }
    if (hookRect && l.s < hookEnd) { rects.push(hookRect); known = true; }
    const first = layoutLine(l, opts(pref, i));
    if (!known || !rects.length || blockOverlap(first, rects, W, H) === 0) return first;

    // cari tempat kosong: coba posisi lain (dan variasi tinggi untuk sisi kiri/kanan), pilih yang tidak menutupi wajah
    let best = first, bestO = blockOverlap(first, rects, W, H);
    for (const pl of PLACES) {
      for (const k of pl === 'kiri' || pl === 'kanan' ? [i, i + 1, i + 2] : [i]) {
        if (pl === pref && k === i) continue;
        const b = layoutLine(l, opts(pl, k));
        const o = blockOverlap(b, rects, W, H);
        if (o < bestO - 1e-6) { best = b; bestO = o; }
        if (o === 0) return b;
      }
    }
    return best;
  });
}

/** Isi watermark teks, kalau dipakai. */
export const wmText = (clip: Clip) => (clip.watermark.enabled && clip.watermark.source === 'teks' && clip.watermark.text?.trim() ? clip.watermark.text.trim() : '');

/** Lama judul hook tampil di awal klip (detik), bawaan. */
export const HOOK_DUR = 3;
/** Lama judul hook klip ini (detik). */
export const hookDurOf = (clip: Clip) => clamp(clip.hookDur ?? HOOK_DUR, 1, 10);
/** Judul hook dipasang dan ada isinya. */
export const hookOn = (clip: Clip) => !!clip.hookTitle && !!stripMarks(clip.hook);

/** Tata letak judul hook gaya referensi: huruf biasa, rata tengah di bawah tengah layar, frasa kunci disorot kotak biru keabuan. */
export function hookRefLayout(clip: Clip, W: number, H: number): RefTitle {
  const vertical = H > W;
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const cy = vertical ? 0.665 : 0.7;
  return layoutRefTitle(clip.hook.trim(), 'funnel', W, H, {
    fs: W * (vertical ? 0.064 : 0.04), maxW: W * (vertical ? Math.min(0.84, (ch?.safe.right ?? 0.92) * 2 - 1 + 0.08) : 0.66), cy,
  });
}

/** Warna kotak sorotan judul/label gaya referensi. */
export const refAccent = (clip: Clip) => (clip.channel ? CHANNELS[clip.channel].accent : REF_ACCENT);

/** Tata letak label nama narasumber (lower third): kotak biru keabuan, teks putih rata tengah, di atas subtitle. */
export function nameTagLayout(clip: Clip, W: number, H: number): { lines: string[]; fs: number; lh: number; cx: number; top: number; bw: number; bh: number; padX: number; padY: number } | null {
  const t = clip.nameTag;
  if (!t || !t.enabled || !t.text.trim()) return null;
  const lines = t.text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const vertical = H > W;
  let fs = W * (vertical ? 0.036 : 0.022);
  const maxW = W * 0.8;
  const widest = () => Math.max(...lines.map((l) => measureEm(l, 'funnel'))) * fs;
  while (widest() > maxW && fs > W * 0.015) fs *= 0.94;
  const lh = fs * 1.12;
  const padX = fs * 0.4, padY = fs * 0.28;
  const bw = widest() + padX * 2, bh = lh * lines.length + padY * 2;
  const cy = H * (vertical ? 0.625 : 0.66);
  return { lines, fs, lh, cx: W / 2, top: cy - bh / 2, bw, bh, padX, padY };
}

/** Label nama tampil pada detik hasil ini? */
export function nameTagAt(clip: Clip, rel: number): boolean {
  const t = clip.nameTag;
  return !!t && t.enabled && !!t.text.trim() && rel >= t.s && rel < t.s + t.d;
}

/** Tata letak judul hook: di atas, dalam area aman channel. Ukuran dalam piksel. */
export function hookLayout(clip: Clip, W: number, H: number): { lines: string[]; fs: number; cx: number; top: number; lh: number; padX: number; padY: number; font: FontKey } {
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const font: FontKey = ch ? 'funnel' : clip.subs.font;
  const text = stripMarks(clip.hook);
  const vertical = H > W;
  const maxW = W * (vertical ? 0.78 : 0.7);
  // pecah jadi maksimal 3 baris, ukuran menyesuaikan
  let fs = W * (vertical ? 0.062 : 0.04);
  let lines: string[] = [];
  for (let k = 0; k < 6; k++) {
    lines = [];
    let cur = '';
    for (const w of text.split(/\s+/)) {
      const t = cur ? cur + ' ' + w : w;
      if (cur && measureEm(t, font) * fs > maxW) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    if (lines.length <= 3) break;
    fs *= 0.88;
  }
  const lh = fs * 1.18;
  const safeTop = ch && vertical ? ch.safe.top : 0.08;
  return { lines, fs, cx: W / 2, top: H * safeTop + H * 0.015, lh, padX: fs * 0.45, padY: fs * 0.28, font };
}

function hookBox(clip: Clip, W: number, H: number): Rect {
  if (clip.hookStyle === 'referensi') {
    const R = hookRefLayout(clip, W, H);
    const wmax = Math.max(...R.rows.map((r) => r.words.length ? r.words[r.words.length - 1].cx + r.words[r.words.length - 1].width / 2 - (r.words[0].cx - r.words[0].width / 2) : 0));
    return { x0: (W / 2 - wmax / 2) / W, x1: (W / 2 + wmax / 2) / W, y0: R.top / H, y1: R.bottom / H };
  }
  const L = hookLayout(clip, W, H);
  const wmax = Math.max(...L.lines.map((x) => measureEm(x, L.font) * L.fs)) + L.padX * 2;
  return { x0: (L.cx - wmax / 2) / W, x1: (L.cx + wmax / 2) / W, y0: (L.top - L.padY) / H, y1: (L.top + L.lh * L.lines.length + L.padY) / H };
}

export function toSrt(clip: Clip): string {
  return clipLines(clip)
    .map((l, i) => `${i + 1}\n${srtTime(l.s)} --> ${srtTime(l.e)}\n${clip.subs.uppercase ? l.text.toLocaleUpperCase('id-ID') : l.text}\n`)
    .join('\n');
}

function assTime(t: number): string {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.min(99, Math.round((t - Math.floor(t)) * 100));
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

const esc = (s: string) => s.replace(/\\/g, '/').replace(/[{}]/g, '').replace(/\r?\n/g, '\\N');

/** assScale: (usWinAscent + usWinDescent) / unitsPerEm. libass memakai ukuran ini sebagai tinggi huruf, jadi ukuran em × assScale = Fontsize ASS. */
export const FONT_FILES: Record<FontKey, { file: string; family: string; bold: boolean; label: string; css: string; weight: number; assScale: number }> = {
  geist: { file: 'Geist_800ExtraBold.ttf', family: 'Geist ExtraBold', bold: false, label: 'Geist', css: "'ClipGeist', 'Nunito Variable', sans-serif", weight: 800, assScale: 1.35 },
  funnel: { file: 'FunnelDisplay_600SemiBold.ttf', family: 'Funnel Display SemiBold', bold: false, label: 'Funnel Display', css: "'ClipFunnel', 'Nunito Variable', sans-serif", weight: 600, assScale: 1.275 },
  montserrat: { file: 'Montserrat_800ExtraBold.ttf', family: 'Montserrat ExtraBold', bold: false, label: 'Montserrat', css: "'ClipMontserrat', 'Nunito Variable', sans-serif", weight: 800, assScale: 1.379 },
  poppins: { file: 'Poppins_700Bold.ttf', family: 'Poppins', bold: true, label: 'Poppins', css: "'ClipPoppins', 'Nunito Variable', sans-serif", weight: 700, assScale: 1.762 },
  bebas: { file: 'BebasNeue_400Regular.ttf', family: 'Bebas Neue', bold: false, label: 'Bebas Neue', css: "'ClipBebas', Impact, sans-serif", weight: 400, assScale: 1.3 },
};

export function hasAssContent(clip: Clip): boolean {
  return (clip.subs.enabled && clipLines(clip).length > 0) || clip.overlays.some((o) => o.text.trim()) || (clip.credit && !!clip.channel)
    || hookOn(clip) || !!wmText(clip) || !!(clip.nameTag?.enabled && clip.nameTag.text.trim());
}

/** Font yang dipakai berkas ASS (untuk disalin ke ffmpeg). */
export function assFonts(clip: Clip): FontKey[] {
  const out = new Set<FontKey>([clip.subs.font]);
  if ((clip.credit && clip.channel) || wmText(clip)) out.add('geist');
  if (hookOn(clip)) out.add(clip.channel || clip.hookStyle === 'referensi' ? 'funnel' : clip.subs.font);
  if (clip.nameTag?.enabled && clip.nameTag.text.trim()) out.add('funnel');
  return [...out];
}

/** Event ASS untuk gaya dinamis (kata muncul satu per satu) dan caption (dengan kotak sorotan). */
function dynamicEvents(clip: Clip, W: number, H: number, srcW: number, srcH: number): string[] {
  const sub = clip.subs;
  const font = FONT_FILES[sub.font];
  const color = hexToAss(sub.color);
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const accent = hexToAss(ch?.accent ?? sub.hlColor);
  const hl = hexToAss(sub.hlColor);
  const ev: string[] = [];
  for (const b of layoutClip(clip, W, H, srcW, srcH)) {
    for (const w of b.words) {
      if (w.e - w.s < 0.03) continue;
      const fs = Math.round(w.em * font.assScale);
      const x = Math.round(w.cx), y = Math.round(w.cy);
      if (sub.style === 'sorot') {
        ev.push(`Dialogue: 3,${assTime(w.s)},${assTime(w.e)},Dyn,,0,0,0,,{\\an5\\pos(${x},${y})\\fs${fs}\\c${color}\\fad(80,0)}${esc(w.w)}`);
      } else if (sub.style === 'caption') {
        if (w.hl) {
          const px = w.em * 0.14, py = w.em * 0.1;
          const bw = Math.round(w.width + px * 2), bh = Math.round(w.em * 1.0 + py * 2);
          const bx = Math.round(w.cx - bw / 2), by = Math.round(w.cy - bh / 2);
          ev.push(`Dialogue: 2,${assTime(w.s)},${assTime(w.e)},Dyn,,0,0,0,,{\\an7\\pos(${bx},${by})\\p1\\bord0\\shad0\\blur0\\c${accent}\\alpha&H33&\\fad(80,0)}m 0 0 l ${bw} 0 ${bw} ${bh} 0 ${bh}{\\p0}`);
        }
        ev.push(`Dialogue: 3,${assTime(w.s)},${assTime(w.e)},Dyn,,0,0,0,,{\\an5\\pos(${x},${y})\\fs${fs}\\c${color}\\fad(80,0)}${esc(w.w)}`);
      } else {
        // muncul per kata dengan efek membesar sedikit
        ev.push(`Dialogue: 3,${assTime(w.s)},${assTime(w.e)},Dyn,,0,0,0,,{\\an5\\pos(${x},${y})\\fs${fs}\\c${color}\\fscx86\\fscy86\\t(0,110,\\fscx100\\fscy100)\\fad(60,0)}${esc(w.w)}`);
      }
    }
    if (sub.style === 'sorot') ev.push(...sorotBoxes(b, hl));
  }
  return ev;
}

/** Jalur kotak bersudut bulat (koordinat drawing ASS). */
function roundBox(w: number, h: number, r: number): string {
  r = Math.min(r, h / 2, w / 2);
  const W = Math.round(w), H = Math.round(h), R = Math.round(r);
  return `m ${R} 0 l ${W - R} 0 b ${W} 0 ${W} 0 ${W} ${R} l ${W} ${H - R} b ${W} ${H} ${W} ${H} ${W - R} ${H} l ${R} ${H} b 0 ${H} 0 ${H} 0 ${H - R} l 0 ${R} b 0 0 0 0 ${R} 0`;
}

/** Ukuran kotak sorotan gaya 'sorot' untuk satu kata (piksel). */
export const sorotBox = (w: { width: number; em: number }) => ({ bw: w.width + w.em * 0.3, bh: w.em * 1.18, r: w.em * 0.16 });

/** Kotak sorotan gaya 'sorot': pindah ke kata yang sedang diucapkan, bergeser halus dari kata sebelumnya. */
function sorotBoxes(b: LBlock, color: string): string[] {
  const ev: string[] = [];
  const ws = b.words;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const s = i === 0 ? b.s : w.ts;
    const e = i + 1 < ws.length ? Math.max(s, ws[i + 1].ts) : b.e;
    if (e - s < 0.02) continue;
    const { bw, bh, r } = sorotBox(w);
    const x = Math.round(w.cx), y = Math.round(w.cy);
    let anim = `\\pos(${x},${y})`;
    if (i > 0) {
      const p = ws[i - 1];
      const pb = sorotBox(p);
      const k = Math.round((pb.bw / bw) * 100);
      anim = `\\move(${Math.round(p.cx)},${Math.round(p.cy)},${x},${y},0,140)\\fscx${k}\\t(0,140,\\fscx100)`;
    }
    ev.push(`Dialogue: 2,${assTime(s)},${assTime(e)},Dyn,,0,0,0,,{\\an5${anim}\\p1\\bord0\\shad0\\blur0.6\\c${color}\\alpha&H33&${i === 0 ? '\\fad(80,0)' : ''}}${roundBox(bw, bh, r)}{\\p0}`);
  }
  return ev;
}

/** Bangun file ASS untuk subtitle dan teks overlay. srcW/srcH dipakai untuk menaruh subtitle di samping narasumber. */
export function toAss(clip: Clip, W: number, H: number, srcW = 1920, srcH = 1080): string {
  const font = FONT_FILES[clip.subs.font];
  const sub = clip.subs;
  const fs = Math.round((W * sub.size) / 100);
  const bold = font.bold ? -1 : 0;
  const align = sub.position === 'atas' ? 8 : sub.position === 'tengah' ? 5 : 2;
  const marginV = sub.position === 'tengah' ? 0 : Math.round(H * (sub.position === 'atas' ? 0.1 : 0.13));
  const marginLR = Math.round(W * 0.06);
  const white = hexToAss(sub.color);
  const hl = hexToAss(sub.hlColor);

  const styleLine = (name: string, o: { primary: string; secondary: string; outline: string; back: string; border: number; outlineW: number; shadow: number }) =>
    `Style: ${name},${font.family},${fs},${o.primary},${o.secondary},${o.outline},${o.back},${bold},0,0,0,100,100,0,0,${o.border},${o.outlineW},${o.shadow},${align},${marginLR},${marginLR},${marginV},1`;

  const styles: string[] = [];
  const black = '&H00000000';
  switch (sub.style) {
    case 'karaoke':
      styles.push(styleLine('Sub', { primary: hl, secondary: white, outline: black, back: '&H80000000', border: 1, outlineW: Math.max(2, fs * 0.12), shadow: 0 }));
      break;
    case 'kotak':
      styles.push(styleLine('Sub', { primary: white, secondary: white, outline: '&H20000000', back: '&H20000000', border: 3, outlineW: Math.round(fs * 0.28), shadow: 0 }));
      break;
    case 'garis':
      styles.push(styleLine('Sub', { primary: white, secondary: white, outline: black, back: '&H80000000', border: 1, outlineW: Math.max(3, fs * 0.2), shadow: 0 }));
      break;
    default:
      styles.push(styleLine('Sub', { primary: white, secondary: white, outline: '&H66000000', back: '&H80000000', border: 1, outlineW: Math.max(1, fs * 0.04), shadow: Math.max(1, Math.round(fs * 0.05)) }));
  }
  // gaya dinamis: huruf putih dengan bayangan halus (posisi & ukuran per kata lewat tag)
  styles.push(`Style: Dyn,${font.family},${fs},${white},${white},&H90000000,&H90000000,${bold},0,0,0,100,100,0,0,1,${Math.max(1, Math.round(W * 0.0012))},${Math.max(1, Math.round(W * 0.0025))},5,0,0,0,1`);
  styles.push(`Style: Credit,Geist ExtraBold,${Math.round(W * 0.016 * 1.35)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`);
  // gaya dasar untuk teks overlay (warna & ukuran diatur per baris lewat tag)
  styles.push(`Style: Ov,${font.family},${fs},&H00FFFFFF,&H00FFFFFF,${black},&H80000000,${bold},0,0,0,100,100,0,0,1,${Math.max(2, fs * 0.1)},0,5,${marginLR},${marginLR},0,1`);

  styles.push(`Style: Hook,${FONT_FILES[clip.channel ? 'funnel' : sub.font].family},${fs},&H00FFFFFF,&H00FFFFFF,${black},&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1`);
  styles.push(`Style: OvBox,${font.family},${fs},&H00FFFFFF,&H00FFFFFF,${black},&H80000000,${bold},0,0,0,100,100,0,0,3,${Math.round(fs * 0.3)},0,5,${marginLR},${marginLR},0,1`);

  const events: string[] = [];
  const dur = outDuration(clip);

  if (sub.enabled && isDynamic(clip)) {
    events.push(...dynamicEvents(clip, W, H, srcW, srcH));
  } else if (sub.enabled) {
    for (const l of shownLines(clip)) {
      let text: string;
      if (sub.style === 'karaoke' && l.words?.length) {
        const ws = l.words;
        text = ws
          .map((w, i) => {
            const next = ws[i + 1];
            const endT = next ? next.s : l.e;
            const cs = Math.max(1, Math.round((endT - w.s) * 100));
            return `{\\k${cs}}${esc(w.w)}`;
          })
          .join(' ');
        // jeda sebelum kata pertama
        const lead = Math.round((ws[0].s - l.s) * 100);
        if (lead > 0) text = `{\\k${lead}}` + text;
      } else {
        text = esc(sub.uppercase ? l.text.toLocaleUpperCase('id-ID') : l.text);
      }
      events.push(`Dialogue: 0,${assTime(l.s)},${assTime(l.e)},Sub,,0,0,0,,${text}`);
    }
  }

  for (const o of clip.overlays) {
    if (!o.text.trim()) continue;
    const s = clamp(o.s / (clip.speed || 1), 0, dur);
    const e = clamp(o.e / (clip.speed || 1), 0, dur);
    if (e - s < 0.05) continue;
    events.push(`Dialogue: 1,${assTime(s)},${assTime(e)},${o.bg ? 'OvBox' : 'Ov'},,0,0,0,,${overlayTags(o, W, H)}${esc(o.text)}`);
  }

  // judul hook gaya referensi: teks putih rata tengah, frasa kunci di atas kotak biru keabuan
  if (hookOn(clip) && clip.hookStyle === 'referensi') {
    const R = hookRefLayout(clip, W, H);
    const hf = FONT_FILES.funnel;
    const end = assTime(Math.min(dur, hookDurOf(clip)));
    const acc = hexToAss(refAccent(clip));
    for (const run of R.runs) {
      const bw = Math.round(run.x1 - run.x0), bh = Math.round(R.lh * 0.98);
      events.push(`Dialogue: 5,${assTime(0)},${end},Hook,,0,0,0,,{\\an7\\pos(${Math.round(run.x0)},${Math.round(run.cy - bh / 2)})\\p1\\bord0\\shad0\\c${acc}\\alpha&H33&\\fad(200,250)}m 0 0 l ${bw} 0 ${bw} ${bh} 0 ${bh}{\\p0}`);
    }
    for (const row of R.rows) {
      for (const w of row.words) {
        events.push(`Dialogue: 6,${assTime(0)},${end},Hook,,0,0,0,,{\\an5\\pos(${Math.round(w.cx)},${Math.round(row.cy)})\\fn${hf.family}\\fs${Math.round(R.fs * hf.assScale)}\\bord0\\shad${Math.max(1, Math.round(R.fs * 0.04))}\\4c&H000000&\\4a&H70&\\fad(200,250)}${esc(w.w)}`);
      }
    }
  }

  // label nama narasumber (lower third)
  const tag = nameTagLayout(clip, W, H);
  if (tag && clip.nameTag) {
    const s = clamp(clip.nameTag.s, 0, dur), e = clamp(clip.nameTag.s + clip.nameTag.d, 0, dur);
    if (e - s > 0.1) {
      const hf = FONT_FILES.funnel;
      const acc = hexToAss(refAccent(clip));
      events.push(`Dialogue: 5,${assTime(s)},${assTime(e)},Hook,,0,0,0,,{\\an7\\pos(${Math.round(tag.cx - tag.bw / 2)},${Math.round(tag.top)})\\p1\\bord0\\shad0\\c${acc}\\alpha&H40&\\fad(200,200)}m 0 0 l ${Math.round(tag.bw)} 0 ${Math.round(tag.bw)} ${Math.round(tag.bh)} 0 ${Math.round(tag.bh)}{\\p0}`);
      tag.lines.forEach((ln, i) => {
        events.push(`Dialogue: 6,${assTime(s)},${assTime(e)},Hook,,0,0,0,,{\\an5\\pos(${Math.round(tag.cx)},${Math.round(tag.top + tag.padY + tag.lh * (i + 0.5))})\\fn${hf.family}\\fs${Math.round(tag.fs * hf.assScale)}\\bord0\\shad0\\fad(200,200)}${esc(ln)}`);
      });
    }
  }

  // judul hook di 3 detik awal
  if (hookOn(clip) && clip.hookStyle !== 'referensi') {
    const L = hookLayout(clip, W, H);
    const hf = FONT_FILES[L.font];
    const end = assTime(Math.min(dur, hookDurOf(clip)));
    L.lines.forEach((ln, i) => {
      const t = ln;
      const w = measureEm(t, L.font) * L.fs + L.padX * 2;
      const y0 = L.top + L.lh * i - (i === 0 ? L.padY : 0);
      const bh = L.lh + (i === 0 ? L.padY : 0) + (i === L.lines.length - 1 ? L.padY : 0);
      const bx = Math.round(L.cx - w / 2), by = Math.round(y0);
      events.push(`Dialogue: 5,${assTime(0)},${end},Hook,,0,0,0,,{\\an7\\pos(${bx},${by})\\p1\\bord0\\shad0\\c&H000000&\\alpha&H40&\\fad(120,200)}m 0 0 l ${Math.round(w)} 0 ${Math.round(w)} ${Math.round(bh)} 0 ${Math.round(bh)}{\\p0}`);
      events.push(`Dialogue: 6,${assTime(0)},${end},Hook,,0,0,0,,{\\an5\\pos(${Math.round(L.cx)},${Math.round(L.top + L.lh * (i + 0.5))})\\fn${hf.family}\\fs${Math.round(L.fs * hf.assScale)}\\fad(120,200)}${esc(t)}`);
    });
  }

  // watermark teks di sudut
  const wt = wmText(clip);
  if (wt) {
    const wm = clip.watermark;
    const m = Math.round(W * 0.04);
    const an = { ki: 7, ka: 9, bi: 1, ba: 3 }[wm.corner];
    const x = wm.corner === 'ki' || wm.corner === 'bi' ? m : W - m;
    const y = wm.corner === 'ki' || wm.corner === 'ka' ? m : H - m;
    const a = Math.round((1 - wm.opacity) * 255).toString(16).padStart(2, '0').toUpperCase();
    const wfs = Math.round(W * (wm.size / 100) * 0.24 * FONT_FILES.geist.assScale);
    events.push(`Dialogue: 7,${assTime(0)},${assTime(dur)},Credit,,0,0,0,,{\\an${an}\\pos(${x},${y})\\fs${wfs}\\bord${Math.max(1, Math.round(wfs * 0.06))}\\3c&H000000&\\alpha&H${a}&}${esc(wt)}`);
  }

  if (clip.credit && clip.channel) {
    // kredit aset tegak di tepi kiri
    const cr = CHANNELS[clip.channel].credit;
    events.push(`Dialogue: 4,${assTime(0)},${assTime(dur)},Credit,,0,0,0,,{\\an5\\pos(${Math.round(W * 0.03)},${Math.round(H * 0.47)})\\frz90\\alpha&H40&}${esc(cr)}`);
  }

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

function overlayTags(o: TextOverlay, W: number, H: number): string {
  const fs = Math.round((W * o.size) / 100);
  const x = Math.round(o.x * W);
  const y = Math.round(o.y * H);
  const base = `\\an5\\pos(${x},${y})\\fs${fs}\\c${hexToAss(o.color)}\\fad(150,150)`;
  if (o.bg) {
    return `{${base}\\bord${Math.round(fs * 0.3)}\\3c${hexToAss(o.bg)}\\4c${hexToAss(o.bg)}\\shad0}`;
  }
  return `{${base}}`;
}
