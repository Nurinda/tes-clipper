import type { Clip, ClipKind, Transcript } from '../types';
import { presetById, subsWithPreset } from './presets';
import { REF_COLOR, REF_HOOK } from './look';

/**
 * Template video: satu-satunya template adalah gaya video referensi kumparanTEKNO.
 * Sekali klik mengatur subtitle sorot geser, judul pembuka, dan warna gelap sinematik.
 */
export type TemplateId = 'referensi';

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
  { id: 'referensi', name: 'Tekno Referensi', desc: 'Gaya video referensi: subtitle kapital kecil dengan kotak sorot yang bergeser per kata, judul pembuka dengan frasa disorot, subtitle disembunyikan selama judul, warna gelap sinematik.', kinds: ['penting', 'humor', 'quote', 'kontroversial', 'emosional', 'tips'], tags: ['Sorot bergeser', 'Judul pembuka', 'Gelap sinematik'], swatch: 'linear-gradient(135deg,#0b0d10,#9cacbc)' },
];

/** Tampilan klip yang diubah oleh template (untuk kembali ke "Editan awal"). */
export type Look = Pick<Clip, 'subs' | 'effects' | 'transition' | 'zoom' | 'progress' | 'hookTitle' | 'hookStyle' | 'hookDur' | 'hookHideSubs' | 'brightness' | 'contrast' | 'saturation' | 'fadeIn' | 'fadeOut'>;
export function lookOf(c: Clip): Look {
  return {
    subs: c.subs, effects: c.effects ?? [], transition: c.transition ?? 'langsung', zoom: c.zoom, progress: !!c.progress,
    hookTitle: !!c.hookTitle, hookStyle: c.hookStyle ?? 'referensi', hookDur: c.hookDur ?? 5, hookHideSubs: !!c.hookHideSubs, brightness: c.brightness, contrast: c.contrast, saturation: c.saturation, fadeIn: c.fadeIn, fadeOut: c.fadeOut,
  };
}

export function rankTemplates(_c: Clip): { t: VideoTemplate; score: number }[] {
  return TEMPLATES.map((t) => ({ t, score: 1 }));
}

/** Perubahan klip untuk memakai template. Tampilan sebelumnya disimpan supaya bisa kembali ke "Editan awal". */
export function applyTemplate(c: Clip, _id: TemplateId, tr: Transcript | null): Partial<Clip> {
  const preset = presetById(c.channel === 'tekno' ? 'tekno-referensi' : 'umum-sorot-biru', c.channel);
  const orig = c.template ? c.lookOrig ?? lookOf(c) : lookOf(c);
  return {
    template: 'referensi',
    lookOrig: orig,
    ...REF_HOOK,
    subs: subsWithPreset(c, preset, tr),
    // video referensi nyaris tanpa efek: hanya potongan bersih
    effects: [],
    transition: 'langsung',
    zoom: 'mati',
    progress: false,
    hookTitle: !!c.hook.trim(),
    ...REF_COLOR,
    fadeIn: 0, fadeOut: 0,
  };
}

/** Kembali ke editan awal (sebelum template dipakai). */
export function removeTemplate(c: Clip): Partial<Clip> {
  return { ...(c.lookOrig ?? {}), template: null, lookOrig: null };
}
