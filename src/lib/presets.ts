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

/** 6 preset yang mengikuti guideline kumparanTEKNO: Geist ExtraBold putih, sorotan #9CACBC. */
const TEKNO: CaptionPreset[] = [
  { id: 'tekno-dinamis', name: 'Tekno Dinamis', style: 'dinamis', font: 'geist', size: 6.2, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 3, channel: 'tekno' },
  { id: 'tekno-caption', name: 'Tekno Caption', style: 'caption', font: 'geist', size: 6.2, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 5, channel: 'tekno' },
  { id: 'tekno-satu', name: 'Tekno Satu Kata', style: 'dinamis', font: 'geist', size: 6.6, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 1, channel: 'tekno' },
  { id: 'tekno-bawah', name: 'Tekno Bawah', style: 'dinamis', font: 'geist', size: 5.4, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 4, channel: 'tekno' },
  { id: 'tekno-karaoke', name: 'Tekno Sorot', style: 'karaoke', font: 'geist', size: 5.6, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 4, channel: 'tekno' },
  { id: 'tekno-tenang', name: 'Tekno Tenang', style: 'minimal', font: 'geist', size: 5, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: false, placement: 'auto', position: 'bawah', maxWords: 6, channel: 'tekno' },
  // dari video referensi: satu baris kapital kecil di sepertiga bawah, kotak #9CACBC bergeser ke kata yang diucapkan
  { id: 'tekno-referensi', name: 'Tekno Referensi', style: 'sorot', font: 'geist', size: 4.8, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 3, channel: 'tekno' },
];

/** 6 preset umum untuk video tanpa channel. */
const UMUM: CaptionPreset[] = [
  { id: 'umum-tegas-kuning', name: 'Tegas Kuning', style: 'karaoke', font: 'montserrat', size: 6.6, color: '#FFFFFF', hlColor: '#FFD60A', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 3 },
  { id: 'umum-putih-bersih', name: 'Putih Bersih', style: 'minimal', font: 'poppins', size: 5.4, color: '#FFFFFF', hlColor: '#FFFFFF', uppercase: false, placement: 'auto', position: 'bawah', maxWords: 4 },
  { id: 'umum-kotak-hitam', name: 'Kotak Hitam', style: 'kotak', font: 'montserrat', size: 5.6, color: '#FFFFFF', hlColor: '#FFD60A', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 3 },
  { id: 'umum-bebas-merah', name: 'Bebas Merah', style: 'karaoke', font: 'bebas', size: 8.4, color: '#FFFFFF', hlColor: '#FF4040', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 3 },
  { id: 'umum-satu-kata', name: 'Satu Kata', style: 'dinamis', font: 'montserrat', size: 6.6, color: '#FFFFFF', hlColor: '#FFD60A', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 1 },
  { id: 'umum-caption-hijau', name: 'Caption Hijau', style: 'caption', font: 'poppins', size: 6, color: '#FFFFFF', hlColor: '#22C55E', uppercase: true, placement: 'auto', position: 'bawah', maxWords: 5 },
  { id: 'umum-sorot-biru', name: 'Sorot Bergeser', style: 'sorot', font: 'geist', size: 4.8, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 3 },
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
