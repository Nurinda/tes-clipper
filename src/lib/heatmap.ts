import type { HeatPoint } from '../types';

export interface HeatResult { id: string; title: string | null; duration: number | null; markers: HeatPoint[] }

export const isYoutubeUrl = (u: string) => /(youtube\.com\/(watch|shorts|live|embed)|youtu\.be\/)/i.test(u.trim());

/** Ambil grafik Most Replayed lewat Netlify Function (YouTube tidak bisa dibaca langsung dari browser). */
export async function fetchHeatmap(url: string, signal?: AbortSignal): Promise<HeatResult> {
  let res: Response;
  try {
    res = await fetch(`${import.meta.env.BASE_URL}.netlify/functions/heatmap?url=${encodeURIComponent(url.trim())}`, { signal });
  } catch {
    throw new Error('Tidak bisa menghubungi layanan heatmap. Fitur ini hanya jalan di situs yang di-deploy di Netlify.');
  }
  const type = res.headers.get('content-type') || '';
  if (!type.includes('json')) throw new Error('Layanan heatmap belum tersedia di alamat ini (hanya jalan di situs Netlify).');
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error || `Gagal mengambil heatmap (kode ${res.status}).`);
  return j as HeatResult;
}

/** Nilai heatmap tertinggi (0..1) yang beririsan dengan [s, e]. */
export function heatMax(heat: HeatPoint[] | null | undefined, s: number, e: number): number {
  let m = 0;
  for (const h of heat || []) if (h.e > s && h.s < e) m = Math.max(m, h.v);
  return m;
}

/** Nilai heatmap rata-rata tertimbang di [s, e]. */
export function heatMean(heat: HeatPoint[] | null | undefined, s: number, e: number): number {
  let sum = 0, w = 0;
  for (const h of heat || []) {
    const o = Math.min(e, h.e) - Math.max(s, h.s);
    if (o > 0) { sum += h.v * o; w += o; }
  }
  return w ? sum / w : 0;
}

/** Titik paling ramai di [s, e] (detik), atau null kalau tidak ada yang menonjol. */
export function heatPeak(heat: HeatPoint[] | null | undefined, s: number, e: number, min = 0.55): number | null {
  let best: HeatPoint | null = null;
  for (const h of heat || []) if (h.e > s && h.s < e && h.v >= min && (!best || h.v > best.v)) best = h;
  return best ? Math.max(s, best.s) : null;
}
