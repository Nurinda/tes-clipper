import type { Clip, ClipEffect, ClipKind, Transcript, Transition, ZoomLevel } from '../types';
import { autoEffects, newEffect } from './effects';
import { presetById, subsWithPreset } from './presets';
import { clipLines } from './subtitles';
import { outDuration } from './segments';

/**
 * Template video siap pakai (mirip template CapCut): satu klik mengatur gaya subtitle,
 * efek, transisi, warna, judul hook, dan bar progres sekaligus. Efeknya disusun dari isi klip,
 * jadi tiap klip dapat hasil yang sesuai konteksnya.
 */
export type TemplateId = 'berita' | 'receh' | 'quote' | 'haru' | 'tips' | 'referensi';

export interface VideoTemplate {
  id: TemplateId;
  name: string;
  desc: string;
  /** cocok untuk jenis momen ini */
  kinds: ClipKind[];
  tags: string[];
  /** warna latar kartu */
  swatch: string;
}

export const TEMPLATES: VideoTemplate[] = [
  { id: 'berita', name: 'Berita Tegas', desc: 'Caption rapi dengan kata kunci disorot, zoom cepat di poin penting, kilat di setiap sambungan.', kinds: ['penting', 'kontroversial'], tags: ['Caption', 'Zoom poin', 'Bar progres'], swatch: 'linear-gradient(135deg,#0f172a,#334155)' },
  { id: 'receh', name: 'Receh Ngakak', desc: 'Satu kata besar per ketukan, layar goyang saat tertawa, zoom keluar-masuk yang lincah, warna lebih cerah.', kinds: ['humor'], tags: ['Satu kata', 'Goyang', 'Warna cerah'], swatch: 'linear-gradient(135deg,#f59e0b,#ef4444)' },
  { id: 'quote', name: 'Quote Sinematik', desc: 'Subtitle tenang tanpa huruf kapital, zoom pelan terus-menerus, warna sinematik, cocok untuk kutipan kuat.', kinds: ['quote'], tags: ['Zoom pelan', 'Sinematik', 'Tenang'], swatch: 'linear-gradient(135deg,#1e293b,#64748b)' },
  { id: 'haru', name: 'Cerita Haru', desc: 'Warna hangat, masuk dan keluar perlahan, pembuka hitam putih seperti kilas balik.', kinds: ['emosional'], tags: ['Hangat', 'Kilas balik', 'Fade'], swatch: 'linear-gradient(135deg,#7c2d12,#d97706)' },
  { id: 'referensi', name: 'Tekno Referensi', desc: 'Meniru video referensi: subtitle kapital kecil dengan kotak sorot yang bergeser per kata, judul pembuka dengan frasa disorot, subtitle disembunyikan selama judul, warna gelap sinematik.', kinds: ['penting', 'kontroversial'], tags: ['Sorot bergeser', 'Judul pembuka', 'Gelap sinematik'], swatch: 'linear-gradient(135deg,#0b0d10,#9cacbc)' },
  { id: 'tips', name: 'Tips Cepat', desc: 'Kata yang diucapkan tersorot seperti karaoke, bar progres, zoom di pertanyaan dan angka, transisi zoom.', kinds: ['tips'], tags: ['Sorot kata', 'Bar progres', 'Zoom angka'], swatch: 'linear-gradient(135deg,#065f46,#10b981)' },
];

/** Tampilan klip yang diubah oleh template (untuk kembali ke "Editan awal"). */
export type Look = Pick<Clip, 'subs' | 'effects' | 'transition' | 'zoom' | 'progress' | 'hookTitle' | 'hookStyle' | 'hookDur' | 'hookHideSubs' | 'brightness' | 'contrast' | 'saturation' | 'fadeIn' | 'fadeOut'>;
export function lookOf(c: Clip): Look {
  return {
    subs: c.subs, effects: c.effects ?? [], transition: c.transition ?? 'langsung', zoom: c.zoom, progress: !!c.progress,
    hookTitle: !!c.hookTitle, hookStyle: c.hookStyle ?? 'kotak', hookDur: c.hookDur ?? 3, hookHideSubs: !!c.hookHideSubs, brightness: c.brightness, contrast: c.contrast, saturation: c.saturation, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
  };
}

/** Urutkan template dari yang paling cocok dengan isi klip. */
export function rankTemplates(c: Clip): { t: VideoTemplate; score: number }[] {
  const text = clipLines(c).map((l) => l.text).join(' ').toLocaleLowerCase('id-ID');
  const has = (re: RegExp) => (text.match(re) || []).length;
  const sig: Record<TemplateId, number> = {
    berita: has(/\b(pemerintah|data|persen|kebijakan|menteri|presiden|harus|penting|kasus|resmi|undang|aturan)\b/g),
    receh: has(/\b(ha){2,}\w*|wkwk\w*|hehe\w*|lucu|ngakak|becanda|bercanda|\(tertawa\)/g) * 2,
    quote: has(/\b(hidup|selalu|jangan|percaya|mimpi|sukses|gagal|kunci|pelajaran)\b/g),
    haru: has(/\b(ibu|ayah|keluarga|sedih|nangis|menangis|rindu|almarhum|perjuangan|sakit)\b/g),
    referensi: has(/\b(lembaga|data|teknologi|digital|siber|aplikasi|internet|keamanan|pribadi|undang|regulasi|platform)\b/g) + (c.channel === 'tekno' ? 1 : 0),
    tips: has(/\b(cara|tips|langkah|pertama|kedua|ketiga|caranya|gunakan|coba|biar|supaya)\b|\d+/g),
  };
  return TEMPLATES.map((t) => ({ t, score: (c.category && t.kinds.includes(c.category) ? 5 : 0) + Math.min(4, sig[t.id]) }))
    .sort((a, b) => b.score - a.score);
}

/** Efek kontekstual tiap template, disusun dari kalimat di klip. */
function effectsFor(id: TemplateId, c: Clip): ClipEffect[] {
  const dur = outDuration(c);
  const lines = clipLines(c);
  const base = autoEffects(c, null);
  switch (id) {
    case 'berita': {
      // zoom cepat di kalimat penting saja, tanpa goyang
      const out = base.filter((e) => e.kind === 'zoom').map((e) => ({ ...e, amt: 0.4 }));
      const key = /[!?]$|\d|\b(harus|penting|bahaya|mendesak|resmi|kasus|data|persen)\b/i;
      return withSpacedZooms(out, lines, dur, 5, (t) => key.test(t), 0.4);
    }
    case 'receh': {
      const out = base.map((e) => (e.kind === 'goyang' ? { ...e, amt: 0.7 } : { ...e, amt: 0.6 }));
      // zoom keluar di awal tiap kalimat yang cukup panjang, jaga jarak 5 detik
      let last = -10;
      for (const l of lines) if (l.s - last >= 5 && !out.some((e) => Math.abs(e.t - l.s) < 2)) { out.push({ ...newEffect('zoomkeluar', l.s), d: 0.8, amt: 0.6 }); last = l.s; }
      return out;
    }
    case 'quote':
      // satu zoom pelan panjang sepanjang klip
      return [{ ...newEffect('zoompelan', 0), d: Math.max(1, dur - 0.3), amt: 0.6 }];
    case 'haru':
      return [{ ...newEffect('hitamputih', 0), d: Math.min(2.5, dur * 0.2) }, { ...newEffect('zoompelan', Math.min(2.5, dur * 0.2)), d: Math.max(1, dur * 0.6), amt: 0.4 }];
    case 'referensi':
      // video referensi nyaris tanpa efek: hanya potongan bersih
      return [];
    case 'tips': {
      const key = /\d|\?$|\b(pertama|kedua|ketiga|caranya|cara|tips|langkah|apa|bagaimana)\b/i;
      return withSpacedZooms([], lines, dur, 3.5, (t) => key.test(t), 0.4);
    }
  }
}

/**
 * Tambah zoom di kalimat yang cocok (jarak minimal `gap` detik). Kalau klip tidak punya kalimat yang cocok,
 * zoom ditaruh di awal kalimat yang cukup panjang supaya template tetap terasa hidup.
 */
function withSpacedZooms(out: ClipEffect[], lines: { s: number; e: number; text: string }[], dur: number, gap: number, match: (t: string) => boolean, amt: number): ClipEffect[] {
  const free = (t: number) => out.every((e) => Math.abs(e.t - t) >= gap) && t + 0.5 < dur;
  for (const l of lines) if (match(l.text.trim()) && free(l.s)) out.push({ ...newEffect('zoom', l.s), amt });
  if (out.length < Math.max(1, Math.floor(dur / 10))) for (const l of lines) if (l.e - l.s > 0.9 && free(l.s)) out.push({ ...newEffect('zoom', l.s), amt: amt * 0.85 });
  return out.sort((a, b) => a.t - b.t);
}

interface Spec { preset: [string, string]; transition: Transition; zoom: ZoomLevel; progress: boolean; hookTitle: boolean; color: [number, number, number]; fade: [number, number]; extra?: Partial<Clip> }
const SPEC: Record<TemplateId, Spec> = {
  // preset: [untuk channel Tekno, untuk tanpa channel]; color: [kecerahan, kontras, saturasi]
  berita: { preset: ['tekno-caption', 'umum-kotak-hitam'], transition: 'kilat', zoom: 'halus', progress: true, hookTitle: true, color: [0, 1.05, 1], fade: [0, 0] },
  receh: { preset: ['tekno-satu', 'umum-satu-kata'], transition: 'zoom', zoom: 'sedang', progress: false, hookTitle: true, color: [0.03, 1.06, 1.2], fade: [0, 0] },
  quote: { preset: ['tekno-tenang', 'umum-putih-bersih'], transition: 'langsung', zoom: 'mati', progress: false, hookTitle: false, color: [-0.04, 1.18, 0.85], fade: [0.4, 0.6] },
  haru: { preset: ['tekno-tenang', 'umum-putih-bersih'], transition: 'langsung', zoom: 'halus', progress: false, hookTitle: true, color: [0.03, 1.04, 1.12], fade: [0.6, 0.8] },
  referensi: { preset: ['tekno-referensi', 'umum-sorot-biru'], transition: 'langsung', zoom: 'mati', progress: false, hookTitle: true, color: [-0.04, 1.12, 0.9], fade: [0, 0], extra: { hookStyle: 'referensi', hookDur: 5, hookHideSubs: true } },
  tips: { preset: ['tekno-karaoke', 'umum-tegas-kuning'], transition: 'zoom', zoom: 'halus', progress: true, hookTitle: true, color: [0.02, 1.05, 1.08], fade: [0, 0] },
};

/** Perubahan klip untuk memakai template. Tampilan sebelumnya disimpan supaya bisa kembali ke "Editan awal". */
export function applyTemplate(c: Clip, id: TemplateId, tr: Transcript | null): Partial<Clip> {
  const sp = SPEC[id];
  const preset = presetById(c.channel === 'tekno' ? sp.preset[0] : sp.preset[1], c.channel);
  const orig = c.template ? c.lookOrig ?? lookOf(c) : lookOf(c);
  return {
    template: id,
    lookOrig: orig,
    // gaya judul kembali ke editan awal dulu, lalu diganti kalau template ini punya gaya sendiri
    hookStyle: orig.hookStyle, hookDur: orig.hookDur, hookHideSubs: orig.hookHideSubs,
    ...sp.extra,
    subs: subsWithPreset(c, preset, tr),
    effects: effectsFor(id, c),
    transition: sp.transition,
    zoom: sp.zoom,
    progress: sp.progress,
    hookTitle: sp.hookTitle && !!c.hook.trim(),
    brightness: sp.color[0], contrast: sp.color[1], saturation: sp.color[2],
    fadeIn: sp.fade[0], fadeOut: sp.fade[1],
  };
}

/** Kembali ke editan awal (sebelum template dipakai). */
export function removeTemplate(c: Clip): Partial<Clip> {
  return { ...(c.lookOrig ?? {}), template: null, lookOrig: null };
}
