export type Aspect = '9:16' | '1:1' | '4:5' | '16:9' | 'asli';
export type Fit = 'fokus' | 'crop' | 'blur' | 'fit';
/** 'sorot' = satu baris kapital utuh, kotak sorotan bergeser mengikuti kata yang diucapkan (gaya video referensi kumparanTEKNO). */
export type SubStyleName = 'dinamis' | 'caption' | 'karaoke' | 'kotak' | 'minimal' | 'garis' | 'sorot';
/** Tempat subtitle di layar. 'auto' = dipilih otomatis di ruang kosong samping narasumber. */
export type Placement = 'auto' | 'kiri' | 'kanan' | 'atas' | 'tengah' | 'bawah';
export type ZoomLevel = 'mati' | 'halus' | 'sedang';
export type ChannelId = 'tekno';
export type ClipKind = 'penting' | 'humor' | 'quote' | 'kontroversial' | 'emosional' | 'tips';
export type FontKey = 'geist' | 'funnel' | 'montserrat' | 'poppins' | 'bebas';
export type SubPosition = 'atas' | 'tengah' | 'bawah';
export type Corner = 'ka' | 'ki' | 'ba' | 'bi';
/** Format klip di pilihan awal: menentukan rasio dan cara mengisi bingkai. */
export type ClipFormat = 'face' | 'blur' | 'square' | 'feed' | 'landscape' | 'asli';
/** Titik grafik Most Replayed YouTube: rentang detik dan intensitas 0..1. */
export interface HeatPoint { s: number; e: number; v: number }
/** Efek video pada waktu hasil tertentu. */
export type EffectKind = 'zoom' | 'zoompelan' | 'zoomkeluar' | 'goyang' | 'kilat' | 'hitamputih';
export interface ClipEffect { id: string; kind: EffectKind; t: number; d: number; amt: number }
export type Transition = 'langsung' | 'kilat' | 'zoom';
export interface ClipScores { hook: number; flow: number; value: number }

export interface Word { w: string; s: number; e: number }
export interface Segment { id: number; s: number; e: number; text: string }
export interface Transcript { language?: string; segments: Segment[]; words: Word[] }

export interface SubLine { id: string; s: number; e: number; text: string; words?: Word[]; place?: Placement }

/** Satu bagian video sumber (detik). */
export interface Part { s: number; e: number }

/** Titik bingkai: mulai detik t (waktu sumber), pusat wajah di (x, y) 0..1. cut = pindah langsung tanpa transisi. */
export interface FrameKey { t: number; x: number; y: number; cut: boolean; /** indeks bagian klip */ p?: number }
/** Semua wajah yang terlihat di satu sampel (waktu sumber), tiap wajah [x, y, w, h] dalam 0..1 frame sumber. */
export interface FaceBoxes { t: number; f: number[][]; /** indeks bagian klip */ p?: number }
export interface Framing {
  status: 'none' | 'done' | 'failed';
  keys: FrameKey[];
  /** kotak wajah per sampel, dipakai supaya subtitle tidak menutupi wajah */
  boxes?: FaceBoxes[];
  /** rentang yang dianalisis, untuk tahu kapan perlu analisis ulang */
  sig: string;
}

export interface SubSettings {
  enabled: boolean;
  style: SubStyleName;
  font: FontKey;
  size: number;        // persen dari lebar video
  color: string;
  hlColor: string;
  position: SubPosition;
  maxWords: number;
  uppercase: boolean;
  placement: Placement;
  lines: SubLine[];
  genStart: number;
  genEnd: number;
  edited: boolean;
}

export interface TextOverlay {
  id: string;
  text: string;
  s: number;           // detik relatif dari awal klip
  e: number;
  x: number;           // 0..1 (titik tengah)
  y: number;
  size: number;        // persen dari lebar video
  color: string;
  bg: string | null;
}

export interface Watermark {
  enabled: boolean;
  source: 'kumparan' | 'kumparan-putih' | 'custom' | 'channel' | 'teks';
  customDataUrl?: string;
  /** isi watermark teks (source 'teks') */
  text?: string;
  corner: Corner;
  size: number;        // persen dari lebar video
  opacity: number;     // 0..1
}

/** 'referensi' = gaya sampul video referensi kumparanTEKNO: gelap sinematik, judul tengah-bawah dengan frasa disorot. */
export type CoverTemplate = 'bawah' | 'kotak' | 'minimal' | 'referensi';
export interface CoverSettings {
  time: number | null;   // detik di video sumber; null = belum dipilih otomatis
  focusX: number;
  focusY: number;
  template: CoverTemplate;
  text: string | null;   // null = otomatis dari teks pembuka / judul
  color: string;
  accent: string;
  logo: boolean;
  textSize: number;      // pengali ukuran huruf
  /** kredit aset tegak di kiri (template referensi) */
  credit?: boolean;
}

/** Gaya judul hook: 'kotak' = latar gelap di atas (lama), 'referensi' = judul tengah-bawah dengan frasa disorot seperti video referensi. */
export type HookStyle = 'kotak' | 'referensi';

/** Label nama narasumber (lower third) di atas subtitle, seperti di video referensi. */
export interface NameTag {
  enabled: boolean;
  /** baris dipisah Enter, misalnya "Aditya Panji,\nPemimpin Redaksi\nkumparanTEKNO" */
  text: string;
  /** mulai (detik hasil) */
  s: number;
  /** lama tampil (detik) */
  d: number;
}

export interface Clip {
  id: string;
  title: string;
  description: string;
  hashtags: string[];
  hook: string;
  reason: string;
  score: number;
  scoreAi: number | null;
  scoreEnergy: number;
  start: number;
  end: number;
  /** bagian tambahan yang disambung setelah [start, end] (klip lompat) */
  extra: Part[];
  category: ClipKind | null;
  aspect: Aspect;
  fit: Fit;
  posX: number;        // 0..1
  posY: number;
  speed: number;
  volume: number;      // 0..2
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  musicName: string | null;
  musicVolume: number; // 0..1
  brightness: number;  // -0.5..0.5
  contrast: number;    // 0.5..1.5
  saturation: number;  // 0..2
  subs: SubSettings;
  overlays: TextOverlay[];
  watermark: Watermark;
  cover?: CoverSettings;
  framing: Framing;
  zoom: ZoomLevel;
  channel: ChannelId | null;
  endtag: boolean;
  credit: boolean;
  /** bagi layar atas-bawah otomatis saat dua orang terlihat (format Face 9:16) */
  split?: boolean;
  /** tampilkan judul hook di 3 detik awal */
  hookTitle?: boolean;
  /** gaya judul hook (kosong = 'kotak') */
  hookStyle?: HookStyle;
  /** lama judul hook tampil (detik), kosong = 3 */
  hookDur?: number;
  /** sembunyikan subtitle selama judul hook tampil (seperti video referensi) */
  hookHideSubs?: boolean;
  /** label nama narasumber */
  nameTag?: NameTag | null;
  /** skor Hook · Flow · Value dari AI (0..100) */
  scores?: ClipScores | null;
  /** nilai Most Replayed tertinggi di klip (0..1), kalau datanya ada */
  heat?: number | null;
  /** klip ini disusun dengan hook di depan */
  hookFront?: boolean;
  /** rentang sebelum hook dipasang, untuk melepas hook */
  hookOrig?: { start: number; end: number; extra: Part[] } | null;
  /** detik klimaks pilihan AI (waktu sumber) */
  peak?: number | null;
  /** efek video (zoom, goyang, kilat, hitam-putih) */
  effects?: ClipEffect[];
  /** bar progres tipis di bawah video */
  progress?: boolean;
  /** transisi di sambungan antar bagian */
  transition?: Transition;
  /** buang shot yang tidak ada orangnya */
  skipEmpty?: boolean;
  /** template video yang sedang dipakai */
  template?: 'berita' | 'receh' | 'quote' | 'haru' | 'tips' | 'referensi' | null;
  /** tampilan sebelum template dipakai ("Editan awal") */
  lookOrig?: Pick<Clip, 'subs' | 'effects' | 'transition' | 'zoom' | 'progress' | 'hookTitle' | 'hookStyle' | 'hookDur' | 'hookHideSubs' | 'brightness' | 'contrast' | 'saturation' | 'fadeIn' | 'fadeOut'> | null;
  /** rentang sebelum shot kosong dibuang */
  emptyOrig?: { start: number; end: number; extra: Part[] } | null;
}

export interface EnergyData {
  step: number;        // detik per titik
  rms: number[];       // 0..1 dinormalisasi
  silence: number[];   // titik tengah jeda (detik)
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  size: number;
  transcript: Transcript | null;
  energy: EnergyData | null;
  clips: Clip[];
  analysis: AnalysisOptions;
}

export type ContentStyle = 'podcast' | 'tutorial' | 'gaming' | 'vlog' | 'webinar' | 'wawancara' | 'berita';

export interface AnalysisOptions {
  targetDur: number;
  maxClips: number;
  contentStyle: ContentStyle;
  language: string;    // 'id', 'en', ... atau 'auto'
  useAi: boolean;
  kinds: ClipKind[];
  allowJump: boolean;
  channel: ChannelId | null;
  /** format klip (rasio + bingkai) */
  format?: ClipFormat;
  /** bagi layar atas-bawah untuk shot dua orang */
  split?: boolean;
  /** permintaan khusus ke AI, misalnya "semua momen dia marah" */
  focus?: string;
  /** gabungkan semua momen jadi satu klip */
  compile?: boolean;
  /** taruh 5 detik paling klimaks di depan */
  hookFront?: boolean;
  /** judul hook gaya AIDA + tampil di 3 detik awal */
  aida?: boolean;
  /** link YouTube untuk data Most Replayed */
  heatUrl?: string;
  heat?: HeatPoint[] | null;
}

export const ASPECT_RATIO: Record<Exclude<Aspect, 'asli'>, [number, number]> = {
  '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '16:9': [16, 9],
};
