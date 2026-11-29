import type { Clip, Part } from '../types';

/** Semua bagian klip sesuai urutan tayang. Bagian pertama adalah [start, end]. */
export function partsOf(c: Pick<Clip, 'start' | 'end'> & { extra?: Part[] }): Part[] {
  const out: Part[] = [{ s: c.start, e: c.end }];
  for (const p of c.extra || []) if (p.e - p.s >= 0.3) out.push(p);
  return out;
}

/** Durasi klip di sumber (belum dibagi kecepatan). */
export function srcDuration(c: Pick<Clip, 'start' | 'end'> & { extra?: Part[] }): number {
  return partsOf(c).reduce((a, p) => a + (p.e - p.s), 0);
}

/** Durasi hasil (sudah memperhitungkan kecepatan). */
export function outDuration(c: Clip): number {
  return srcDuration(c) / (c.speed || 1);
}

export interface MappedPart extends Part { i: number; o: number }
/** Bagian beserta posisi mulainya di hasil (o, detik sumber kumulatif, belum dibagi kecepatan). */
export function mappedParts(c: Pick<Clip, 'start' | 'end'> & { extra?: Part[] }): MappedPart[] {
  let o = 0;
  return partsOf(c).map((p, i) => { const m = { ...p, i, o }; o += p.e - p.s; return m; });
}

/** Waktu sumber → waktu hasil (detik, sudah dibagi kecepatan). null kalau di luar klip. */
export function srcToOut(c: Clip, t: number, hint?: number): number | null {
  const ps = mappedParts(c);
  const cand = hint !== undefined && ps[hint] ? [ps[hint], ...ps] : ps;
  for (const p of cand) if (t >= p.s - 1e-3 && t <= p.e + 1e-3) return (p.o + (t - p.s)) / (c.speed || 1);
  return null;
}

/** Waktu hasil → waktu sumber. */
export function outToSrc(c: Clip, out: number): number {
  const x = out * (c.speed || 1);
  const ps = mappedParts(c);
  for (const p of ps) if (x < p.o + (p.e - p.s)) return p.s + Math.max(0, x - p.o);
  const last = ps[ps.length - 1];
  return last.e;
}

/** Bagian yang memuat waktu sumber t (indeks), atau -1. */
export function partIndexAt(c: Clip, t: number): number {
  return partsOf(c).findIndex((p) => t >= p.s - 0.05 && t < p.e);
}
