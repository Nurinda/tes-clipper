import type { Clip, FontKey, Part, Placement, SubLine, SubSettings, Transcript, Word, TextOverlay } from '../types';
import { clamp, hexToAss, pad, uid } from './utils';
import { mappedParts, partsOf, outDuration } from './segments';
import { autoPlace, layoutLine, type LBlock } from './sublayout';
import { CHANNELS } from './channels';
import { faceInFrame } from './framing';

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

export function updateLineText(line: SubLine, text: string): SubLine {
  return { ...line, text, words: distributeWords(text, line.s, line.e) };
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

export const isDynamic = (clip: Clip) => clip.subs.style === 'dinamis' || clip.subs.style === 'caption';

/** Tata letak semua baris subtitle gaya dinamis/caption untuk ukuran bingkai W×H. */
export function layoutClip(clip: Clip, W: number, H: number, srcW: number, srcH: number): LBlock[] {
  const sub = clip.subs;
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const safe = ch?.safe;
  const vertical = H > W;
  return clipLines(clip).map((l, i) => {
    let place: Exclude<Placement, 'auto'>;
    const want = l.place && l.place !== 'auto' ? l.place : sub.placement;
    if (want && want !== 'auto') place = want;
    else {
      const face = faceInFrame(clip, l.src, srcW, srcH);
      const fallback = clip.fit === 'blur' || clip.fit === 'fit' ? (vertical ? 'bawah' : 'bawah') : 'bawah';
      place = autoPlace(face, i, sub.style, fallback);
    }
    return layoutLine(l, {
      W, H, style: sub.style, font: sub.font, size: sub.size, uppercase: sub.uppercase, place, index: i,
      safeTop: safe?.top ?? 0.1, safeBottom: safe?.bottom ?? 0.88, safeRight: vertical ? safe?.right : undefined,
    });
  });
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
  return (clip.subs.enabled && clipLines(clip).length > 0) || clip.overlays.some((o) => o.text.trim()) || (clip.credit && !!clip.channel);
}

/** Font yang dipakai berkas ASS (untuk disalin ke ffmpeg). */
export function assFonts(clip: Clip): FontKey[] {
  const out = new Set<FontKey>([clip.subs.font]);
  if (clip.credit && clip.channel) out.add('geist');
  return [...out];
}

/** Event ASS untuk gaya dinamis (kata muncul satu per satu) dan caption (dengan kotak sorotan). */
function dynamicEvents(clip: Clip, W: number, H: number, srcW: number, srcH: number): string[] {
  const sub = clip.subs;
  const font = FONT_FILES[sub.font];
  const color = hexToAss(sub.color);
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const accent = hexToAss(ch?.accent ?? sub.hlColor);
  const ev: string[] = [];
  for (const b of layoutClip(clip, W, H, srcW, srcH)) {
    for (const w of b.words) {
      if (w.e - w.s < 0.03) continue;
      const fs = Math.round(w.em * font.assScale);
      const x = Math.round(w.cx), y = Math.round(w.cy);
      if (sub.style === 'caption') {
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

  styles.push(`Style: OvBox,${font.family},${fs},&H00FFFFFF,&H00FFFFFF,${black},&H80000000,${bold},0,0,0,100,100,0,0,3,${Math.round(fs * 0.3)},0,5,${marginLR},${marginLR},0,1`);

  const events: string[] = [];
  const dur = outDuration(clip);

  if (sub.enabled && isDynamic(clip)) {
    events.push(...dynamicEvents(clip, W, H, srcW, srcH));
  } else if (sub.enabled) {
    for (const l of clipLines(clip)) {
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
