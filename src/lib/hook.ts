import type { Clip, EnergyData, HeatPoint, Part, Transcript, Word } from '../types';
import { meanEnergy } from './audio';
import { heatPeak } from './heatmap';
import { partsOf } from './segments';

/**
 * Hook di depan: potongan paling klimaks ditaruh di awal klip, lalu disambung cerita sebelum kejadian.
 * Potongan hook tidak dipaku 5 detik: dimulai di awal kalimat/frasa tempat klimaks terjadi dan
 * berhenti di akhir kalimat atau jeda bicara terdekat (sekitar 3 sampai 8 detik).
 */

const END_PUNCT = /[.!?…]["')\]]*$/;
const SOFT_PUNCT = /[,;:—-]["')\]]*$/;

/** Titik klimaks: heatmap YouTube, lalu pilihan AI, lalu bagian dengan suara paling keras. */
export function findPeak(c: Clip, heat: HeatPoint[] | null | undefined, energy: EnergyData | null): number | null {
  const range = { s: c.start, e: c.end };
  const h = heatPeak(heat, range.s, range.e);
  if (h !== null) return h;
  if (c.peak != null && c.peak >= range.s && c.peak < range.e) return c.peak;
  if (!energy) return null;
  let best = -1, bt: number | null = null;
  for (let t = range.s + 0.5; t < range.e - 1.5; t += 0.25) {
    const v = meanEnergy(energy, t, t + 1.5);
    if (v > best) { best = v; bt = t; }
  }
  return bt;
}

/** Batas awal frasa yang memuat waktu t (mundur maksimal 3 detik). */
function phraseStart(words: Word[], t: number, min: number): number {
  let i = words.findIndex((w) => w.e > t);
  if (i < 0) return t;
  const lim = t - 3;
  while (i > 0) {
    const prev = words[i - 1], cur = words[i];
    if (cur.s < lim || prev.s < min) break;
    if (END_PUNCT.test(prev.w) || cur.s - prev.e >= 0.35) break;
    i--;
  }
  return Math.max(min, words[i].s - 0.08);
}

/** Akhir hook: akhir kalimat atau jeda terdekat ke ±5 detik, antara 2,5 dan 8 detik. */
export function hookEnd(words: Word[], hs: number, max: number, want = 5): number {
  const cands: { e: number; score: number }[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const d = w.e - hs;
    if (w.s < hs || d < 2.5 || d > 8 || w.e > max) continue;
    const next = words[i + 1];
    const gap = next ? next.s - w.e : 1;
    let kind = 0;
    if (END_PUNCT.test(w.w)) kind = 3;
    else if (gap >= 0.5) kind = 2;
    else if (SOFT_PUNCT.test(w.w) || gap >= 0.3) kind = 1;
    if (!kind) continue;
    // utamakan akhir kalimat, lalu yang paling dekat ke durasi yang diinginkan
    cands.push({ e: w.e + Math.min(0.15, Math.max(0, gap - 0.05)), score: kind * 2 - Math.abs(d - want) * 0.6 });
  }
  if (cands.length) return cands.sort((a, b) => b.score - a.score)[0].e;
  // tidak ada jeda yang pas: akhiri di ujung kata terdekat
  const near = words.filter((w) => w.s >= hs && w.e <= Math.min(max, hs + 8));
  if (near.length) return near.reduce((b, w) => (Math.abs(w.e - hs - want) < Math.abs(b.e - hs - want) ? w : b)).e + 0.1;
  return Math.min(max, hs + want);
}

/** Susun ulang klip dengan hook di depan. null kalau tidak ada klimaks yang bisa dipakai. */
export function applyHook(
  c: Clip, tr: Transcript | null, heat: HeatPoint[] | null | undefined, energy: EnergyData | null, targetDur?: number,
): Partial<Clip> | null {
  const base: Clip = c.hookFront && c.hookOrig ? { ...c, ...c.hookOrig } : c;
  const parts = partsOf(base);
  const peak = findPeak({ ...base, start: Math.min(...parts.map((p) => p.s)), end: Math.max(...parts.map((p) => p.e)) }, heat, energy);
  if (peak === null) return null;
  const host = parts.find((p) => peak >= p.s && peak < p.e);
  if (!host) return null;
  const words = (tr?.words ?? []).filter((w) => w.e > host.s && w.s < host.e).sort((a, b) => a.s - b.s);
  const hs = words.length ? phraseStart(words, peak, host.s) : Math.max(host.s, peak - 0.5);
  const he = words.length ? hookEnd(words, hs, host.e) : Math.min(host.e, hs + 5);
  if (he - hs < 2) return null;

  // cerita sebelum kejadian: semua bagian sebelum hook
  const story: Part[] = [];
  for (const p of parts) {
    if (p.e <= hs) story.push(p);
    else if (p.s < hs) story.push({ s: p.s, e: hs });
    if (p === host) break;
  }
  let storyDur = story.reduce((a, p) => a + p.e - p.s, 0);
  const want = Math.max(8, (targetDur ?? (base.end - base.start)) - (he - hs));
  if (storyDur > want + 2) {
    // cerita terlalu panjang: ambil bagian terakhir sebelum kejadian, mulai di awal kalimat
    let need = want;
    const kept: Part[] = [];
    for (let i = story.length - 1; i >= 0 && need > 0; i--) {
      const p = story[i];
      if (p.e - p.s <= need) { kept.unshift(p); need -= p.e - p.s; continue; }
      let ss = p.e - need;
      const all = (tr?.words ?? []).filter((w) => w.s >= ss - 0.05 && w.s < Math.min(p.e - 3, ss + 4)).sort((a, b) => a.s - b.s);
      for (const w of all) {
        const pw = (tr?.words ?? []).filter((x) => x.e <= w.s + 0.01 && x.e > w.s - 3).sort((a, b) => b.e - a.e)[0];
        if (!pw || END_PUNCT.test(pw.w) || w.s - pw.e >= 0.5) { ss = Math.max(p.s, w.s - 0.1); break; }
      }
      kept.unshift({ s: ss, e: p.e });
      need = 0;
    }
    story.splice(0, story.length, ...kept);
    storyDur = story.reduce((a, p) => a + p.e - p.s, 0);
  }
  if (storyDur < 6) {
    // klimaks terlalu di depan: mundur ke awal kalimat sebelumnya
    const back = Math.max(0, hs - want);
    const sw = (tr?.words ?? []).filter((w) => w.s >= back && w.s < hs).sort((a, b) => a.s - b.s);
    let ss = back;
    for (let i = 0; i < sw.length; i++) { const pw = (tr?.words ?? []).find((x) => x.e <= sw[i].s && x.e > sw[i].s - 2); if (!pw || END_PUNCT.test(pw.w)) { ss = sw[i].s - 0.1; break; } }
    story.splice(0, story.length, { s: Math.max(0, ss), e: hs });
    storyDur = hs - ss;
  }
  if (storyDur < 3) return null;
  return {
    start: hs, end: he, extra: story, hookFront: true,
    hookOrig: c.hookFront && c.hookOrig ? c.hookOrig : { start: c.start, end: c.end, extra: c.extra },
  };
}

/** Lepas hook: kembalikan urutan bagian seperti semula. */
export function removeHook(c: Clip): Partial<Clip> {
  if (!c.hookOrig) return { hookFront: false };
  return { ...c.hookOrig, hookFront: false, hookOrig: null };
}
