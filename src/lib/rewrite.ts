import type { Clip, Transcript } from '../types';
import { chatJson, type Cred } from './openai';
import { partsOf } from './segments';

const SCHEMA = {
  name: 'teks_klip',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'hook', 'description', 'hashtags'],
    properties: {
      title: { type: 'string' },
      hook: { type: 'string' },
      description: { type: 'string' },
      hashtags: { type: 'array', items: { type: 'string' } },
    },
  },
};

export function clipText(tr: Transcript, clip: Clip): string {
  return partsOf(clip).map((p) => tr.segments.filter((s) => s.e > p.s && s.s < p.e).map((s) => s.text).join(' ')).join(' … ');
}

export async function rewriteMeta(key: string | Cred, model: string, tr: Transcript, clip: Clip, lang: string, aida = false) {
  const text = clipText(tr, clip);
  if (!text.trim()) throw new Error('Tidak ada ucapan di rentang klip ini.');
  const bahasa = lang === 'auto' ? 'bahasa yang sama dengan transkrip' : lang === 'id' ? 'bahasa Indonesia' : `bahasa dengan kode "${lang}"`;
  const sys = `Kamu editor media daring. Tulis ulang judul, teks pembuka, deskripsi, dan tagar untuk satu klip video pendek, dalam ${bahasa}.
Tulis seperti manusia: lugas, wajar, tidak lebay, tanpa emoji, tanpa huruf kapital semua. Judul maksimal 70 karakter dan harus sesuai isi klip, hindari kata klise seperti "wajib tonton" atau "viral". ${aida ? 'Teks pembuka adalah judul hook gaya AIDA (menarik perhatian dan bikin penasaran) maksimal 60 karakter, tanpa clickbait palsu.' : 'Teks pembuka maksimal 12 kata.'} Deskripsi 1 sampai 2 kalimat. Tagar 3 sampai 5 tanpa tanda #. Jangan mengarang fakta di luar transkrip. Balas hanya JSON.`;
  const res = await chatJson<{ title: string; hook: string; description: string; hashtags: string[] }>(
    key, model, sys, `Transkrip klip:\n${text}`, SCHEMA,
  );
  return {
    title: res.title.trim(),
    hook: res.hook.trim(),
    description: res.description.trim(),
    hashtags: res.hashtags.map((h) => h.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean).slice(0, 6),
  };
}

const COVER_SCHEMA = {
  name: 'teks_sampul',
  schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } },
};

/** Teks pendek dan kuat untuk gambar sampul (maksimal 6 kata). */
export async function rewriteCoverText(key: string | Cred, model: string, tr: Transcript, clip: Clip, lang: string): Promise<string> {
  const text = clipText(tr, clip);
  if (!text.trim()) throw new Error('Tidak ada ucapan di rentang klip ini.');
  const bahasa = lang === 'auto' ? 'bahasa yang sama dengan transkrip' : lang === 'id' ? 'bahasa Indonesia' : `bahasa dengan kode "${lang}"`;
  const ref = (clip.cover?.template ?? '') === 'referensi';
  const sys = ref
    ? `Kamu editor sampul video kumparanTEKNO. Tulis satu judul sampul dalam ${bahasa}: 7 sampai 11 kata, huruf biasa (bukan kapital semua), gaya bahasa santai tapi tetap berita, merangkum inti klip, contohnya "Urgent lembaga PDP dibentuk buat lindungi *data warga* yang bocor". Tandai SATU frasa kunci (1 sampai 3 kata) dengan bintang di awal dan akhir frasa. Tanpa emoji, tanpa tanda seru, jangan mengarang fakta di luar transkrip. Balas hanya JSON.`
    : `Kamu desainer sampul video di media daring. Tulis satu teks sampul dalam ${bahasa}: singkat (3 sampai 6 kata), jelas, dan membuat orang ingin menonton, tapi tetap jujur terhadap isi klip. Tanpa emoji, tanpa tanda seru berlebihan, tanpa kata klise seperti "wajib tonton" atau "viral". Balas hanya JSON.`;
  const res = await chatJson<{ text: string }>(key, model, sys, `Judul klip: ${clip.title}\nTranskrip:\n${text}`, COVER_SCHEMA);
  return res.text.trim().replace(/^["“]|["”]$/g, '');
}
