import type { Clip, CoverSettings, SubSettings } from '../types';

/**
 * Satu-satunya gaya visual klip: gaya video referensi kumparanTEKNO.
 * - Subtitle: kapital Geist, satu baris di sepertiga bawah, kotak #9CACBC bergeser ke kata yang diucapkan.
 * - Judul pembuka: putih rata tengah di bawah wajah, frasa kunci disorot, subtitle disembunyikan selama judul.
 * - Warna gelap sinematik, tanpa zoom otomatis.
 * - Sampul: gelap sinematik, judul tengah-bawah dengan frasa disorot, logo kanan atas, kredit tegak di kiri.
 */
export const REF_SUBS: Pick<SubSettings, 'style' | 'font' | 'size' | 'color' | 'hlColor' | 'uppercase' | 'placement' | 'position' | 'maxWords'> = {
  style: 'sorot', font: 'geist', size: 4.8, color: '#FFFFFF', hlColor: '#9CACBC', uppercase: true, placement: 'bawah', position: 'bawah', maxWords: 3,
};

export const REF_COLOR = { brightness: -0.04, contrast: 1.12, saturation: 0.9 };

export const REF_HOOK: Pick<Clip, 'hookStyle' | 'hookDur' | 'hookHideSubs'> = { hookStyle: 'referensi', hookDur: 5, hookHideSubs: true };

export const REF_COVER: Pick<CoverSettings, 'template' | 'color' | 'accent' | 'logo' | 'credit'> = {
  template: 'referensi', color: '#FFFFFF', accent: '#9CACBC', logo: true, credit: true,
};
