import type { ChannelId, Clip, ClipKind, FontKey } from '../types';

/**
 * Daftar channel dan aset branding-nya.
 *
 * Menambah channel baru cukup dengan menambah satu entri di sini dan menaruh
 * asetnya di public/channels/<id>/:
 *   logo-stacked.png       logo di sudut video (PNG transparan)
 *   endtag-vertikal.mp4    endtag 9:16, bagian hijau (green screen) jadi transisi di atas klip
 *   endtag-landscape.mp4   endtag 16:9
 * Untuk mengganti aset, timpa file di folder itu tanpa mengubah kode.
 */
export interface Channel {
  id: ChannelId;
  name: string;
  /** logo di sudut video */
  logo: string;
  /** lebar logo, persen dari lebar video */
  logoSize: number;
  /** jarak logo dari tepi: [kanan/kiri dalam persen lebar, atas/bawah dalam persen tinggi] */
  logoInset: [number, number];
  logoOpacity: number;
  /** area aman teks (0..1): atas, bawah, kanan (ruang ikon aplikasi) */
  safe: { top: number; bottom: number; right: number };
  font: FontKey;
  endtag: {
    vertical: string;
    landscape: string;
    /** durasi berkas endtag (detik) */
    dur: number;
    /** endtag mulai sekian detik sebelum klip selesai (bagian hijau menampilkan klip) */
    lead: number;
    /** warna green screen di berkas endtag */
    key: string;
  };
  /** teks kredit kecil tegak di tepi kiri */
  credit: string;
  /** warna kotak sorotan untuk gaya caption */
  accent: string;
}

export const CHANNELS: Record<ChannelId, Channel> = {
  tekno: {
    id: 'tekno',
    name: 'kumparanTEKNO',
    logo: 'channels/tekno/logo-stacked.png',
    // guideline ISI 1 (1080×1920): logo 147×57 px, opasitas 80%, margin kanan 70 px, area aman atas 285 px
    logoSize: 13.6,
    logoInset: [6.5, 14.8],
    logoOpacity: 0.8,
    endtag: {
      vertical: 'channels/tekno/endtag-vertikal.mp4',
      landscape: 'channels/tekno/endtag-landscape.mp4',
      dur: 3.72,
      lead: 0.9,
      key: '0x0FFD12',
    },
    credit: 'Aset: kumparan Video',
    // warna primer kumparanTEKNO, dipakai untuk kotak sorotan subtitle (opasitas 80%)
    accent: '#9CACBC',
    // display area 1080×1350 di tengah: 285 px atas/bawah, 180 px kanan untuk ikon aplikasi
    safe: { top: 0.148, bottom: 0.852, right: 0.833 },
    font: 'geist',
  },
};

export const CHANNEL_LIST: Channel[] = Object.values(CHANNELS);

export const KIND_LABEL: Record<ClipKind, string> = {
  penting: 'Penting / informatif',
  humor: 'Humor / receh',
  quote: 'Quote / kutipan',
  kontroversial: 'Kontroversial / debat',
  emosional: 'Emosional / cerita',
  tips: 'Tips / edukasi',
};
export const KIND_SHORT: Record<ClipKind, string> = {
  penting: 'Penting', humor: 'Receh', quote: 'Quote', kontroversial: 'Panas', emosional: 'Emosi', tips: 'Tips',
};

export const asset = (p: string) => `${import.meta.env.BASE_URL}${p}`;

/** Gaya bawaan channel: subtitle putih per kata, fokus narasumber, logo, kredit, endtag. */
export function channelPatch(clip: Clip, id: ChannelId | null, keepFit = false): Partial<Clip> {
  if (!id) {
    return { channel: null, endtag: false, credit: false, watermark: { ...clip.watermark, source: clip.watermark.source === 'channel' ? 'kumparan-putih' : clip.watermark.source } };
  }
  const ch = CHANNELS[id];
  return {
    channel: id,
    endtag: true,
    credit: true,
    zoom: clip.zoom === 'mati' ? 'halus' : clip.zoom,
    fit: !keepFit && clip.aspect === '9:16' && (clip.fit === 'blur' || clip.fit === 'crop') ? 'fokus' : clip.fit,
    watermark: { ...clip.watermark, enabled: true, source: 'channel', corner: 'ka', size: ch.logoSize, opacity: ch.logoOpacity },
    subs: { ...clip.subs, style: 'dinamis', color: '#FFFFFF', uppercase: true, placement: 'auto', font: ch.font, maxWords: Math.min(clip.subs.maxWords, 3) },
  };
}
