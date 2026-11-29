import type { Clip, Aspect, Fit, CoverSettings } from '../types';
import { uid } from './utils';

export const DEFAULT_COVER: CoverSettings = {
  time: null, focusX: 0.5, focusY: 0.4, template: 'bawah', text: null,
  color: '#FFFFFF', accent: '#FFD60A', logo: true, textSize: 1,
};

export interface ClipDefaults { aspect: Aspect; fit: Fit }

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
