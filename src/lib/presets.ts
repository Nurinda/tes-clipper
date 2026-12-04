import type { ChannelId, FontKey, Placement, SubPosition, SubSettings, SubStyleName, Transcript } from '../types';
import type { Clip } from '../types';
import { regenSubs } from './subtitles';

/** Preset gaya caption: kumpulan pengaturan tampilan subtitle (tanpa isi teks). */
export interface CaptionPreset {
  id: string;
  name: string;
  style: SubStyleName;
  font: FontKey;
  size: number;
  color: string;
  hlColor: string;
  uppercase: boolean;
  placement: Placement;
  position: SubPosition;
  maxWords: number;
  /** preset bawaan channel tertentu; kosong = cocok untuk semua */
  channel?: ChannelId;
}

/** Satu-satunya preset: gaya video referensi kumparanTEKNO (Geist kapital, kotak #9CACBC bergeser ke kata yang diucapkan). */
const TEKNO: CaptionPreset[] = [
  { id: 'tekno-referensi', name: 'Tekno Referensi', style: 'sorot', font: 'geist', size: 4.8, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 3, channel: 'tekno' },
];

/** Untuk video tanpa channel: gaya yang sama. */
const UMUM: CaptionPreset[] = [
  { id: 'umum-sorot-biru', name: 'Referensi', style: 'sorot', font: 'geist', size: 4.8, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 3 },
];

/** Preset bawaan untuk klip: preset channel kalau klipnya punya channel, kalau tidak preset umum. */
export function builtinPresets(channel: ChannelId | null): CaptionPreset[] {
  return channel === 'tekno' ? TEKNO : UMUM;
}

export function presetOf(subs: SubSettings, name: string, id: string): CaptionPreset {
  return {
    id, name, style: subs.style, font: subs.font, size: subs.size, color: subs.color, hlColor: subs.hlColor,
    uppercase: subs.uppercase, placement: subs.placement, position: subs.position, maxWords: subs.maxWords,
  };
}

export function sameLook(subs: SubSettings, p: CaptionPreset): boolean {
  return subs.style === p.style && subs.font === p.font && Math.abs(subs.size - p.size) < 0.05 && subs.color.toUpperCase() === p.color.toUpperCase()
    && subs.uppercase === p.uppercase && subs.placement === p.placement && subs.maxWords === p.maxWords
    && (subs.style !== 'karaoke' && subs.style !== 'caption' && subs.style !== 'sorot' ? true : subs.hlColor.toUpperCase() === p.hlColor.toUpperCase());
}

/** Subtitle baru setelah preset dipakai (baris dibuat ulang kalau jumlah kata per baris berubah dan belum disunting). */
export function subsWithPreset(clip: Clip, p: CaptionPreset, tr: Transcript | null): SubSettings {
  const subs = clip.subs;
  const look = { style: p.style, font: p.font, size: p.size, color: p.color, hlColor: p.hlColor, uppercase: p.uppercase, placement: p.placement, position: p.position };
  if (tr && !subs.edited && p.maxWords !== subs.maxWords) {
    return { ...regenSubs(tr, { ...clip, subs: { ...subs, maxWords: p.maxWords } }), ...look, maxWords: p.maxWords, enabled: true };
  }
  return { ...subs, ...look, maxWords: subs.edited ? subs.maxWords : p.maxWords, enabled: subs.enabled || subs.lines.length > 0 };
}

export const presetById = (id: string, channel: ChannelId | null): CaptionPreset =>
  builtinPresets(channel).find((p) => p.id === id) ?? builtinPresets(channel)[0];
