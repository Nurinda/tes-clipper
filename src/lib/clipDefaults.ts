import type { Clip, Aspect, ClipFormat, Fit, CoverSettings } from '../types';
import { uid } from './utils';

export const DEFAULT_COVER: CoverSettings = {
  time: null, focusX: 0.5, focusY: 0.4, template: 'bawah', text: null,
  color: '#FFFFFF', accent: '#FFD60A', logo: true, textSize: 1,
};

export interface ClipDefaults { aspect: Aspect; fit: Fit }

/** Format di pilihan awal → rasio dan cara mengisi bingkai. Tanpa format, pakai bawaan di Pengaturan. */
export const FORMATS: { v: ClipFormat; label: string; hint: string; aspect: Aspect; fit: Fit }[] = [
  { v: 'face', label: 'Face 9:16', hint: 'Podcast, wawancara. Mengikuti wajah narasumber.', aspect: '9:16', fit: 'fokus' },
  { v: 'blur', label: 'Blur 9:16', hint: 'Video tampil utuh dengan latar blur.', aspect: '9:16', fit: 'blur' },
  { v: 'square', label: 'Square 1:1', hint: 'Feed Instagram, Facebook, LinkedIn.', aspect: '1:1', fit: 'fokus' },
  { v: 'feed', label: 'Feed 4:5', hint: 'Feed Instagram tegak.', aspect: '4:5', fit: 'fokus' },
  { v: 'landscape', label: 'Landscape 16:9', hint: 'YouTube biasa.', aspect: '16:9', fit: 'blur' },
  { v: 'asli', label: 'Rasio asli', hint: 'Tanpa mengubah rasio video.', aspect: 'asli', fit: 'crop' },
];
export function formatDefaults(f: ClipFormat | undefined, aspect: Aspect, fit: Fit): ClipDefaults {
  const x = f ? FORMATS.find((o) => o.v === f) : undefined;
  return x ? { aspect: x.aspect, fit: x.fit } : { aspect, fit };
}

export function makeClip(
  start: number,
  end: number,
  d: ClipDefaults,
  extra: Partial<Clip> = {},
): Clip {
  return {
    id: uid(),
    title: 'Klip baru',
    description: '',
    hashtags: [],
    hook: '',
    reason: '',
    score: 0,
    scoreAi: null,
    scoreEnergy: 0,
    start,
    end,
    extra: [],
    category: null,
    aspect: d.aspect,
    fit: d.fit,
    posX: 0.5,
    posY: 0.5,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    normalize: false,
    musicName: null,
    musicVolume: 0.25,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    subs: {
      enabled: false,
      style: 'dinamis',
      font: 'geist',
      size: 6.2,
      color: '#FFFFFF',
      hlColor: '#9CACBC',
      position: 'bawah',
      maxWords: 3,
      uppercase: true,
      placement: 'auto',
      lines: [],
      genStart: start,
      genEnd: end,
      edited: false,
    },
    overlays: [],
    watermark: { enabled: false, source: 'kumparan-putih', corner: 'ka', size: 18, opacity: 0.9 },
    cover: { ...DEFAULT_COVER },
    framing: { status: 'none', keys: [], sig: '' },
    zoom: 'halus',
    channel: null,
    endtag: false,
    credit: false,
    split: false,
    hookTitle: false,
    scores: null,
    heat: null,
    hookFront: false,
    hookOrig: null,
    peak: null,
    effects: [],
    progress: false,
    transition: 'langsung',
    skipEmpty: true,
    ...extra,
  };
}

/** Lengkapi klip dari proyek versi lama dengan nilai bawaan fitur baru (tanpa mengubah tampilannya). */
export function migrateClip(c: Clip): Clip {
  const x = c as Partial<Clip> & Clip;
  return {
    ...x,
    extra: x.extra ?? [],
    category: x.category ?? null,
    framing: x.framing ?? { status: 'none', keys: [], sig: '' },
    zoom: x.zoom ?? 'mati',
    channel: x.channel ?? null,
    endtag: x.endtag ?? false,
    credit: x.credit ?? false,
    subs: { ...x.subs, uppercase: x.subs.uppercase ?? false, placement: x.subs.placement ?? 'auto' },
  };
}
