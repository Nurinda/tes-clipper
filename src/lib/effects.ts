import type { Clip, ClipEffect, EffectKind, Transcript } from '../types';
import { mappedParts, outDuration } from './segments';
import { clipLines } from './subtitles';
import { clamp, uid } from './utils';

/** Daftar efek: label, durasi bawaan (detik), kekuatan bawaan (0..1). */
export const EFFECTS: Record<EffectKind, { label: string; hint: string; d: number; amt: number }> = {
  zoom: { label: 'Zoom masuk cepat', hint: 'Menyentak masuk untuk penekanan, lalu kembali', d: 1.2, amt: 0.5 },
  zoompelan: { label: 'Zoom masuk pelan', hint: 'Mendekat pelan-pelan', d: 3, amt: 0.5 },
  zoomkeluar: { label: 'Zoom keluar', hint: 'Mulai dekat lalu menjauh', d: 1.5, amt: 0.5 },
  goyang: { label: 'Goyang', hint: 'Layar bergetar singkat, cocok untuk momen kaget atau lucu', d: 0.6, amt: 0.5 },
  kilat: { label: 'Kilat putih', hint: 'Kilatan putih singkat, cocok untuk pergantian', d: 0.35, amt: 0.7 },
  hitamputih: { label: 'Hitam putih', hint: 'Warna hilang sementara, cocok untuk kilas balik', d: 2, amt: 1 },
};

/** Besar zoom maksimal per efek (amt = 1). */
const ZMAX: Partial<Record<EffectKind, number>> = { zoom: 0.3, zoompelan: 0.25, zoomkeluar: 0.25, goyang: 0.06 };

export function newEffect(kind: EffectKind, t: number): ClipEffect {
  return { id: uid(), kind, t: Math.max(0, t), d: EFFECTS[kind].d, amt: EFFECTS[kind].amt };
}

/** Efek dari klip ditambah efek transisi otomatis di sambungan bagian. */
export function allEffects(c: Clip): ClipEffect[] {
  const out = [...(c.effects ?? [])];
  const tr = c.transition ?? 'langsung';
  if (tr !== 'langsung') {
    const speed = c.speed || 1;
    for (const p of mappedParts(c).slice(1)) {
      const o = p.o / speed;
      if (tr === 'kilat') out.push({ id: `tr${p.i}`, kind: 'kilat', t: Math.max(0, o - 0.05), d: 0.35, amt: 0.6 });
      else out.push({ id: `tr${p.i}`, kind: 'zoomkeluar', t: o, d: 0.6, amt: 0.6 });
    }
  }
  const dur = outDuration(c);
  return out.filter((e) => e.t < dur && e.d > 0.05).sort((a, b) => a.t - b.t);
}

const sm = (u: number) => u * u * (3 - 2 * u);

/** Nilai 0..1 tiap efek pada waktu τ (untuk pratinjau). */
function shape(e: ClipEffect, tau: number): number {
  const u = (tau - e.t) / e.d;
  if (u < 0 || u > 1) return 0;
  const x = tau - e.t, left = e.t + e.d - tau;
  switch (e.kind) {
    case 'zoom': return sm(Math.min(1, x / 0.15, left / 0.25));
    case 'zoompelan': return sm(Math.min(u, left / 0.3, 1));
    case 'zoomkeluar': return sm(1 - u);
    case 'goyang': return 1 - u;
    case 'kilat': return (1 - u) * (1 - u);
    case 'hitamputih': return 1;
  }
}

export interface FxState { zoom: number; dx: number; dy: number; flash: number; gray: number }

/** Keadaan efek pada waktu hasil τ: zoom, geser (0..1 lebar/tinggi), kilat (0..1), hitam putih (0..1). */
export function effectState(list: ClipEffect[], tau: number): FxState {
  const st: FxState = { zoom: 1, dx: 0, dy: 0, flash: 0, gray: 0 };
  for (const e of list) {
    const v = shape(e, tau);
    if (!v) continue;
    const a = clamp(e.amt, 0, 1);
    if (e.kind === 'goyang') {
      st.zoom *= 1 + (ZMAX.goyang ?? 0) * a;
      st.dx += Math.sin(tau * 47) * 0.018 * a * v;
      st.dy += Math.cos(tau * 39) * 0.012 * a * v;
    } else if (e.kind === 'kilat') st.flash = Math.max(st.flash, v * a);
    else if (e.kind === 'hitamputih') st.gray = Math.max(st.gray, a);
    else st.zoom *= 1 + (ZMAX[e.kind] ?? 0) * a * v;
  }
  return st;
}

/* ---------- ekspresi ffmpeg ---------- */
const f4 = (v: number) => String(Number(v.toFixed(4)));
const between = (tv: string, a: number, b: number) => `between(${tv},${f4(a)},${f4(b)})`;
/** ekspresi 0..1 bentuk efek dalam variabel waktu tv */
function shapeExpr(e: ClipEffect, tv: string): string {
  const t0 = e.t, t1 = e.t + e.d;
  const u = `clip((${tv}-${f4(t0)})/${f4(e.d)},0,1)`;
  const smooth = (r: string) => `(${r})*(${r})*(3-2*(${r}))`;
  switch (e.kind) {
    case 'zoom': return `${between(tv, t0, t1)}*${smooth(`min(clip((${tv}-${f4(t0)})/0.15,0,1),clip((${f4(t1)}-${tv})/0.25,0,1))`)}`;
    case 'zoompelan': return `${between(tv, t0, t1)}*${smooth(`min(${u},clip((${f4(t1)}-${tv})/0.3,0,1))`)}`;
    case 'zoomkeluar': return `${between(tv, t0, t1)}*${smooth(`1-${u}`)}`;
    case 'goyang': return `${between(tv, t0, t1)}*(1-${u})`;
    case 'kilat': return `${between(tv, t0, t1)}*(1-${u})*(1-${u})`;
    case 'hitamputih': return between(tv, t0, t1);
  }
}

export const hasZoomFx = (l: ClipEffect[]) => l.some((e) => e.kind !== 'kilat' && e.kind !== 'hitamputih');

/** Pengali zoom dari efek. */
export function fxZoomExpr(l: ClipEffect[], tv: string): string {
  const zs = l.filter((e) => e.kind !== 'kilat' && e.kind !== 'hitamputih');
  if (!zs.length) return '1';
  return zs.map((e) => e.kind === 'goyang'
    ? `(1+${f4((ZMAX.goyang ?? 0) * clamp(e.amt, 0, 1))}*${between(tv, e.t, e.t + e.d)})`
    : `(1+${f4((ZMAX[e.kind] ?? 0) * clamp(e.amt, 0, 1))}*${shapeExpr(e, tv)})`).join('*');
}

/** Geseran goyang (bagian dari lebar/tinggi). */
export function fxShakeExpr(l: ClipEffect[], tv: string, axis: 'x' | 'y'): string {
  const gs = l.filter((e) => e.kind === 'goyang');
  if (!gs.length) return '0';
  return gs.map((e) => `${f4((axis === 'x' ? 0.018 : 0.012) * clamp(e.amt, 0, 1))}*${axis === 'x' ? 'sin' : 'cos'}(${tv}*${axis === 'x' ? 47 : 39})*${shapeExpr(e, tv)}`).join('+');
}

/** Kecerahan tambahan untuk kilat (filter eq). */
export function fxFlashExpr(l: ClipEffect[]): string | null {
  const fs = l.filter((e) => e.kind === 'kilat');
  if (!fs.length) return null;
  return fs.map((e) => `${f4(0.9 * clamp(e.amt, 0, 1))}*${shapeExpr(e, 't')}`).join('+');
}

/** Rentang hitam putih untuk opsi enable. */
export function fxGrayEnable(l: ClipEffect[]): string | null {
  const gs = l.filter((e) => e.kind === 'hitamputih');
  return gs.length ? gs.map((e) => between('t', e.t, e.t + e.d)).join('+') : null;
}

/**
 * Efek otomatis: zoom cepat di kalimat seru/tanya dan kata penekanan, zoom pelan di awal,
 * goyang di momen tawa. Jarak antar efek minimal 4 detik supaya tidak berlebihan.
 */
export function autoEffects(c: Clip, _tr: Transcript | null): ClipEffect[] {
  const out: ClipEffect[] = [];
  const dur = outDuration(c);
  const lines = clipLines(c);
  let last = -10;
  const push = (e: ClipEffect) => { if (e.t - last >= 4 && e.t + 0.3 < dur) { out.push(e); last = e.t; } };
  for (const l of lines) {
    const text = l.text.toLocaleLowerCase('id-ID');
    const w0 = l.words?.[0]?.s ?? l.s;
    if (/\b(ha){2,}|wkwk|hehe|hihi|\(tertawa\)/.test(text)) push({ ...newEffect('goyang', w0), amt: 0.4 });
    else if (/[!?]$/.test(l.text.trim())) {
      // zoom di kata terakhir (penekanan)
      const lw = l.words?.[l.words.length - 1];
      push({ ...newEffect('zoom', Math.max(l.s, (lw?.s ?? l.e - 0.8) - 0.1)), d: Math.min(1.4, Math.max(0.7, l.e - (lw?.s ?? l.e - 0.8) + 0.4)), amt: 0.45 });
    }
  }
  // tidak ada kalimat yang menonjol: zoom cepat berkala di awal kalimat panjang
  if (!out.length) for (const l of lines) if (l.e - l.s > 1.2) push({ ...newEffect('zoom', l.s), amt: 0.35 });
  return out.slice(0, Math.max(2, Math.round(dur / 6)));
}
