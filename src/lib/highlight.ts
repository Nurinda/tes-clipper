import type { AnalysisOptions, Clip, ClipKind, ContentStyle, EnergyData, Part, Segment, Transcript } from '../types';
import { KIND_LABEL } from './channels';
import { chatJson, type Cred } from './openai';
import { heatMax, heatMean, heatPeak } from './heatmap';
import { rewriteMeta } from './rewrite';
import { meanEnergy, nearestSilence } from './audio';
import { makeClip, type ClipDefaults } from './clipDefaults';
import { buildPartsLines } from './subtitles';
import { partsOf, srcDuration } from './segments';
import { clamp, fmtTime } from './utils';

interface Candidate {
  start_id: number;
  end_id: number;
  score: number;
  title: string;
  hook: string;
  description: string;
  hashtags: string[];
  reason: string;
  category: string;
  extra_parts: { start_id: number; end_id: number }[];
  peak_id: number;
  hook_score: number;
  flow_score: number;
  value_score: number;
}

const KIND_HINT: Record<ClipKind, string> = {
  penting: 'pernyataan kunci, fakta atau informasi baru, penjelasan inti yang penting diketahui penonton',
  humor: 'momen lucu atau receh: celetukan, candaan, plesetan, jawaban nyeleneh, reaksi spontan, tawa bersama (cari juga penanda seperti "haha", "wkwk", "(tertawa)"), situasi absurd',
  quote: 'kalimat yang gampang dikutip: tegas, padat, bisa berdiri sendiri sebagai kutipan',
  kontroversial: 'opini tajam, kritik, perdebatan, pernyataan yang memancing pro dan kontra',
  emosional: 'cerita pribadi, pengakuan, momen haru, marah, atau kecewa',
  tips: 'tips, cara, saran praktis, atau penjelasan "ternyata begitu" yang bisa langsung dipakai',
};

const STYLE_HINT: Record<ContentStyle, string> = {
  podcast: 'podcast atau obrolan panjang. Cari opini tajam, cerita pribadi, pengakuan, debat, dan kalimat yang gampang dikutip.',
  tutorial: 'tutorial atau penjelasan. Cari tips yang bisa langsung dipraktikkan, kesalahan umum, dan momen "oh, ternyata begitu".',
  gaming: 'siaran gim. Cari momen aksi, kemenangan tipis, reaksi spontan, dan kejadian lucu.',
  vlog: 'vlog. Cari momen lucu, mengharukan, kejutan, dan cerita yang punya awal dan akhir.',
  webinar: 'webinar atau presentasi. Cari kesimpulan penting, data mengejutkan, dan jawaban yang paling berguna bagi penonton.',
  wawancara: 'wawancara. Cari jawaban yang jujur atau mengejutkan, pernyataan penting, dan pertanyaan yang memancing jawaban kuat.',
  berita: 'liputan atau program berita. Cari pernyataan kunci, fakta baru, kutipan narasumber, dan penjelasan yang mudah dipahami.',
};

const LANG_NAME: Record<string, string> = {
  id: 'bahasa Indonesia', en: 'bahasa Inggris', jw: 'bahasa Jawa', su: 'bahasa Sunda', ms: 'bahasa Melayu',
  ar: 'bahasa Arab', zh: 'bahasa Mandarin', ja: 'bahasa Jepang', ko: 'bahasa Korea', es: 'bahasa Spanyol',
  fr: 'bahasa Prancis', de: 'bahasa Jerman', nl: 'bahasa Belanda', hi: 'bahasa Hindi', th: 'bahasa Thai', vi: 'bahasa Vietnam',
};

const SCHEMA = {
  name: 'kandidat_klip',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['candidates'],
    properties: {
      candidates: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['start_id', 'end_id', 'peak_id', 'extra_parts', 'category', 'score', 'hook_score', 'flow_score', 'value_score', 'title', 'hook', 'description', 'hashtags', 'reason'],
          properties: {
            start_id: { type: 'integer' },
            end_id: { type: 'integer' },
            peak_id: { type: 'integer' },
            hook_score: { type: 'integer' },
            flow_score: { type: 'integer' },
            value_score: { type: 'integer' },
            extra_parts: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['start_id', 'end_id'],
                properties: { start_id: { type: 'integer' }, end_id: { type: 'integer' } },
              },
            },
            category: { type: 'string' },
            score: { type: 'integer' },
            title: { type: 'string' },
            hook: { type: 'string' },
            description: { type: 'string' },
            hashtags: { type: 'array', items: { type: 'string' } },
            reason: { type: 'string' },
          },
        },
      },
    },
  },
};

export function systemPrompt(opts: AnalysisOptions, lang: string): string {
  const out = lang && lang !== 'auto' ? LANG_NAME[lang] || lang : 'bahasa yang sama dengan transkrip';
  const kinds: ClipKind[] = opts.kinds?.length ? opts.kinds : ['penting'];
  const kindText = kinds.map((k) => `- "${k}" (${KIND_LABEL[k]}): ${KIND_HINT[k]}`).join('\n');
  const compile = !!opts.compile;
  const jump = compile || opts.hookFront
    ? `- Isi "extra_parts" dengan [] (bagian-bagian akan disusun otomatis).`
    : opts.allowJump
    ? `- Klip boleh dirangkai dari beberapa bagian yang berjauhan (maksimal 3 bagian) kalau digabung jadi satu cerita atau satu argumen yang utuh, misalnya pertanyaan di menit 29 lalu jawabannya di menit 35. Bagian utama diisi di "start_id"/"end_id", bagian tambahan di "extra_parts" sesuai urutan tayang. Total durasi semua bagian tetap mengikuti durasi target. Kalau tidak perlu, isi "extra_parts" dengan [].`
    : `- Isi "extra_parts" dengan [] (klip hanya satu bagian).`;
  return `Kamu editor video media daring yang biasa memilih potongan terbaik dari tayangan panjang untuk dijadikan video pendek (Shorts, Reels, TikTok).

Jenis tayangan: ${STYLE_HINT[opts.contentStyle]}

Cara memilih klip:
- Klip harus utuh: punya pembuka yang langsung menarik dan penutup yang terasa selesai. Jangan mulai atau berhenti di tengah kalimat atau di tengah cerita.
- Tiga detik pertama harus bisa membuat orang berhenti menggulir: pertanyaan, pernyataan berani, fakta mengejutkan, atau konflik.
- Utamakan emosi, informasi baru, kutipan kuat, humor, dan momen puncak. Hindari basa-basi, sapaan, iklan, dan bagian yang butuh konteks panjang.
${compile
    ? `- MODE KOMPILASI: semua potongan nanti dijahit jadi SATU video sepanjang sekitar ${opts.targetDur} detik. Pilih banyak potongan pendek (3 sampai 15 detik) yang masing-masing utuh satu kalimat atau satu reaksi. Pembuka dan penutup tiap potongan tidak perlu dramatis, yang penting cocok dengan permintaan.`
    : `- Durasi tiap klip sekitar ${opts.targetDur} detik (boleh antara ${Math.round(opts.targetDur * 0.6)} dan ${Math.round(opts.targetDur * 1.4)} detik).`}
- Klip tidak boleh saling tumpang tindih.
${jump}
- "peak_id": nomor baris paling klimaks / paling heboh di dalam klip (momen yang paling bikin orang berhenti menggulir).${opts.focus?.trim() ? `

PERMINTAAN KHUSUS dari editor (utamakan ini di atas aturan lain, tapi tetap jangan mengarang): "${opts.focus.trim().slice(0, 400)}". Hanya pilih bagian yang benar-benar sesuai permintaan ini.` : ''}${opts.heat?.length ? `

Sebagian baris diberi tanda (ramai NN%) dari grafik "Most Replayed" YouTube: makin tinggi makin banyak diputar ulang penonton. Jadikan itu petunjuk kuat, tapi tetap pastikan klipnya utuh.` : ''}

Jenis momen yang dicari (hanya ini, isi "category" dengan salah satu kode berikut):
${kindText}
- "score" adalah nilai 0 sampai 100 untuk potensi ditonton sampai habis dan dibagikan. Jujur dalam menilai; jangan beri semua klip nilai tinggi.
- Nilai juga tiga aspek (0 sampai 100): "hook_score" = seberapa kuat 3 detik pertama menahan penonton, "flow_score" = seberapa utuh dan enak alurnya dari awal sampai akhir, "value_score" = seberapa berguna, lucu, atau menyentuh isinya bagi penonton.

Cara menulis (dalam ${out}):
- Tulis seperti redaktur manusia, bukan seperti mesin. Kalimat lugas, wajar, tidak lebay.
- "title": maksimal 70 karakter, menggambarkan isi klip dengan jelas. Boleh memancing penasaran, tapi jangan menjanjikan sesuatu yang tidak ada di klip. Hindari kata klise seperti "wajib tonton", "viral", "bikin kaget", dan jangan memakai huruf kapital semua.
${opts.aida
    ? `- "hook": judul hook gaya AIDA untuk ditampilkan di layar pada 3 detik pertama: maksimal 60 karakter, menarik perhatian (Attention) dan memancing rasa ingin tahu (Interest), tanpa hashtag, tanpa emoji, tanpa clickbait palsu.`
    : `- "hook": satu kalimat pendek (maksimal 12 kata) untuk teks di layar pada 3 detik pertama.`}
- "description": 1 sampai 2 kalimat ringkas untuk keterangan unggahan, tanpa emoji.
- "hashtags": 3 sampai 5 tagar yang relevan, tanpa tanda #.
- "reason": satu kalimat singkat kenapa bagian ini layak jadi klip.
- Jangan mengarang fakta yang tidak ada di transkrip.

Transkrip berbentuk baris "#nomor [menit:detik] teks". Isi "start_id" dan "end_id" dengan nomor baris pertama dan terakhir dari klip (keduanya ikut dipakai). Cara yang sama untuk tiap bagian di "extra_parts". Balas hanya dengan JSON sesuai skema.`;
}

function segLine(s: Segment, heat?: AnalysisOptions['heat']): string {
  const h = heat?.length ? heatMax(heat, s.s, s.e) : 0;
  return `#${s.id} [${fmtTime(s.s)}]${h >= 0.5 ? ` (ramai ${Math.round(h * 100)}%)` : ''} ${s.text}`;
}

function windows(segs: Segment[], size = 1200, overlap = 90): Segment[][] {
  if (!segs.length) return [];
  const total = segs[segs.length - 1].e;
  if (total <= size * 1.15) return [segs];
  const out: Segment[][] = [];
  for (let a = 0; a < total; a += size - overlap) {
    const part = segs.filter((s) => s.e > a && s.s < a + size);
    if (part.length) out.push(part);
    if (a + size >= total) break;
  }
  return out;
}

interface FindArgs {
  transcript: Transcript;
  energy: EnergyData | null;
  duration: number;
  options: AnalysisOptions;
  apiKey: string | Cred;
  model: string;
  defaults: ClipDefaults;
  onStatus: (msg: string, ratio: number) => void;
  signal?: AbortSignal;
}

export async function findHighlightsAi(a: FindArgs): Promise<Clip[]> {
  const { transcript, energy, options, defaults } = a;
  const segs = transcript.segments.map((s, i) => ({ ...s, id: i }));
  transcript.segments = segs;
  if (!segs.length) throw new Error('Transkripnya kosong, jadi belum ada yang bisa dipilih. Pastikan videonya ada suara pembicara.');

  const wins = windows(segs);
  const perWin = options.compile ? clamp(Math.ceil(Math.max(12, options.targetDur / 4) / wins.length) + 2, 6, 24) : clamp(Math.ceil((options.maxClips * 1.7) / wins.length) + 1, 3, 14);
  const sys = systemPrompt(options, options.language === 'auto' ? transcript.language || 'auto' : options.language);
  const all: Candidate[] = [];

  for (let i = 0; i < wins.length; i++) {
    a.onStatus(wins.length > 1 ? `Memilih momen penting (bagian ${i + 1} dari ${wins.length})` : 'Memilih momen penting', i / wins.length);
    const ask = options.compile ? `Pilih sampai ${perWin} potongan pendek yang paling cocok` : `Pilih sampai ${perWin} klip terbaik`;
    const user = `${ask} dari transkrip di bawah. Urutkan dari yang paling kuat.\n\n${wins[i].map((sg) => segLine(sg, options.heat)).join('\n')}`;
    const res = await chatJson<{ candidates: Candidate[] }>(a.apiKey, a.model, sys, user, SCHEMA, a.signal);
    all.push(...(res.candidates || []));
  }
  a.onStatus('Merapikan hasil', 0.95);

  const minD = options.compile ? 1.5 : Math.max(6, options.targetDur * 0.5);
  const maxD = options.compile ? Math.min(20, options.targetDur) : options.targetDur * 1.5;
  const made: Clip[] = [];

  const segRange = (a0: number, a1: number): Part | null => {
    const j0 = clamp(Math.round(a0), 0, segs.length - 1);
    const j1 = clamp(Math.round(a1), 0, segs.length - 1);
    if (j1 < j0) return null;
    const prevEnd = segs[j0 - 1]?.e ?? 0;
    const nextStart = segs[j1 + 1]?.s ?? a.duration;
    const ps = Math.max(prevEnd + 0.05, segs[j0].s - 0.15, 0);
    const pe = Math.min(segs[j1].e + 0.25, Math.max(segs[j1].e, nextStart - 0.02), a.duration);
    return pe - ps >= 2 ? { s: ps, e: pe } : null;
  };

  for (const c of all) {
    const i0 = clamp(Math.round(c.start_id), 0, segs.length - 1);
    let i1 = clamp(Math.round(c.end_id), 0, segs.length - 1);
    if (i1 < i0) continue;
    let start = segs[i0].s;
    let end = segs[i1].e;
    // terlalu pendek: sambung ke kalimat berikutnya
    while (end - start < minD && i1 < segs.length - 1) { i1++; end = segs[i1].e; }
    // terlalu panjang: potong di batas kalimat terakhir yang masih muat
    while (end - start > maxD && i1 > i0) { i1--; end = segs[i1].e; }
    if (end - start < (options.compile ? 1.2 : 3)) continue;
    // beri napas sedikit di awal dan akhir, tapi jangan masuk ke kalimat lain
    const prevEnd = segs[i0 - 1]?.e ?? 0;
    const nextStart = segs[i1 + 1]?.s ?? a.duration;
    start = Math.max(prevEnd + 0.05, start - 0.2, 0);
    const cap = Math.max(end, nextStart - 0.02);
    end = Math.min(end + 0.3, cap, a.duration);

    // bagian tambahan (klip lompat): tidak boleh tumpang tindih dengan bagian lain
    const extra: Part[] = [];
    if (options.allowJump && !options.compile && !options.hookFront) {
      for (const xp of (c.extra_parts || []).slice(0, 2)) {
        const r = segRange(xp.start_id, xp.end_id);
        if (!r) continue;
        const all2 = [{ s: start, e: end }, ...extra];
        if (all2.some((q) => r.s < q.e && r.e > q.s)) continue;
        if (srcDuration({ start, end, extra: [...extra, r] }) > maxD * 1.15) continue;
        extra.push(r);
      }
    }

    const energyScore = meanEnergy(energy, start, end);
    const sc = (v: number) => clamp(Math.round(Number(v) || 50), 0, 100);
    const scores = { hook: sc(c.hook_score), flow: sc(c.flow_score), value: sc(c.value_score) };
    const ai = clamp(Math.round((sc(c.score) + scores.hook * 0.4 + scores.flow * 0.3 + scores.value * 0.3) / 2), 0, 100);
    const parts = [{ s: start, e: end }, ...extra];
    const heat = options.heat?.length ? Math.max(...parts.map((q) => heatMean(options.heat, q.s, q.e) * 0.5 + heatMax(options.heat, q.s, q.e) * 0.5)) : null;
    const final = heat !== null
      ? Math.round(ai * 0.62 + heat * 100 * 0.26 + energyScore * 100 * 0.12)
      : Math.round(ai * 0.82 + energyScore * 100 * 0.18);
    const pi = clamp(Math.round(c.peak_id ?? i0), i0, i1);
    const peak = segs[pi] && segs[pi].s >= start && segs[pi].s < end ? segs[pi].s : null;
    const tags = (c.hashtags || []).map((t) => t.replace(/^#+/, '').replace(/\s+/g, '')).filter(Boolean).slice(0, 6);
    const kinds: string[] = options.kinds?.length ? options.kinds : ['penting'];
    const category = (kinds.includes(c.category) ? c.category : kinds[0]) as ClipKind;
    made.push(
      makeClip(start, end, defaults, {
        extra,
        category,
        title: c.title?.trim() || 'Klip tanpa judul',
        hook: c.hook?.trim() || '',
        description: c.description?.trim() || '',
        hashtags: tags,
        reason: c.reason?.trim() || '',
        score: final,
        scoreAi: ai,
        scoreEnergy: Math.round(energyScore * 100),
        scores,
        heat: heat === null ? null : Math.round(heat * 100) / 100,
        hookTitle: !!options.aida,
        ...({ _peak: peak ?? undefined } as Partial<Clip>),
      }),
    );
  }

  if (options.compile) {
    const one = await compileClip(made, a, segs);
    return one ? [withSubs(one, transcript)] : [];
  }
  let top = pickTop(made, options.maxClips);
  if (options.hookFront) top = top.map((c) => hookFirst(c, segs, transcript, options));
  return top.map((c) => withSubs(stripPeak(c), transcript));
}

const peakOf = (c: Clip) => (c as Clip & { _peak?: number })._peak;
const stripPeak = (c: Clip): Clip => { const x = { ...c } as Clip & { _peak?: number }; delete x._peak; return x; };

/**
 * Hook 5 detik di depan: potongan paling klimaks ditaruh di awal, lalu disambung cerita sebelum kejadian.
 * Klimaks diambil dari grafik Most Replayed kalau ada, kalau tidak dari baris "peak" pilihan AI.
 */
export function hookFirst(c: Clip, segs: Segment[], tr: Transcript, options: AnalysisOptions, hookLen = 5): Clip {
  const peak = heatPeak(options.heat, c.start, c.end) ?? peakOf(c) ?? null;
  if (peak === null) return c;
  // mulai hook di awal kalimat tempat klimaks berada
  const seg = segs.find((s) => peak >= s.s - 0.05 && peak < s.e) ?? segs.find((s) => s.s >= peak);
  let hs = Math.max(c.start, (seg?.s ?? peak) - 0.1);
  // akhiri hook di ujung kata terdekat sesudah ±5 detik
  const ws = tr.words.filter((w) => w.e > hs + hookLen - 1 && w.e <= hs + hookLen + 1.5);
  let he = ws.length ? ws.reduce((b, w) => (Math.abs(w.e - (hs + hookLen)) < Math.abs(b.e - (hs + hookLen)) ? w : b)).e + 0.15 : hs + hookLen;
  he = Math.min(he, c.end);
  if (he - hs < 2.5) { hs = Math.max(c.start, he - hookLen); }
  if (he - hs < 2.5) return c;
  // cerita sebelum kejadian: dari awal klip, atau mundur ke awal kalimat kalau klimaksnya terlalu di depan
  const want = Math.max(6, options.targetDur - (he - hs));
  const back = hs - c.start < 6 ? Math.max(0, hs - want) : Math.max(c.start, hs - want);
  const ss = back <= c.start + 0.01 ? c.start : Math.max(0, (segs.find((s) => s.s >= back - 0.05 && s.s < hs)?.s ?? back) - 0.15);
  if (hs - ss < 3) return c;
  return { ...c, start: hs, end: he, extra: [{ s: ss, e: hs }], hookFront: true };
}

/** Mode kompilasi: semua potongan terbaik dijahit urut waktu jadi satu klip. */
async function compileClip(made: Clip[], a: FindArgs, segs: Segment[]): Promise<Clip | null> {
  const { options } = a;
  const sorted = [...made].sort((x, y) => y.score - x.score);
  const chosen: Clip[] = [];
  let total = 0;
  for (const c of sorted) {
    const d = c.end - c.start;
    if (chosen.some((k) => c.start < k.end && c.end > k.start)) continue;
    if (total + d > options.targetDur * 1.15 && chosen.length) continue;
    chosen.push(c);
    total += d;
    if (total >= options.targetDur || chosen.length >= 14) break;
  }
  if (!chosen.length) return null;
  chosen.sort((x, y) => x.start - y.start);
  const [first, ...rest] = chosen;
  let clip: Clip = stripPeak({
    ...first,
    extra: rest.map((c) => ({ s: c.start, e: c.end })),
    title: options.focus?.trim() ? `Kompilasi: ${options.focus.trim().slice(0, 60)}` : 'Kompilasi momen',
    reason: `Gabungan ${chosen.length} potongan${options.focus?.trim() ? ` yang cocok dengan “${options.focus.trim().slice(0, 60)}”` : ''}.`,
    score: Math.round(chosen.reduce((s, c) => s + c.score, 0) / chosen.length),
    hookFront: false,
  });
  // judul, hook, dan deskripsi untuk keseluruhan kompilasi
  try {
    a.onStatus('Menulis judul kompilasi', 0.97);
    const tr = { segments: segs, words: [] } as Transcript;
    const m = await rewriteMeta(a.apiKey, a.model, tr, clip, options.language === 'auto' ? 'auto' : options.language, !!options.aida);
    clip = { ...clip, ...m, hashtags: m.hashtags.length ? m.hashtags : clip.hashtags };
  } catch { /* judul bawaan tetap dipakai */ }
  return clip;
}

export function withSubs(c: Clip, tr: Transcript | null): Clip {
  if (!tr) return c;
  const lines = buildPartsLines(tr, partsOf(c), c.subs.maxWords);
  return { ...c, subs: { ...c.subs, enabled: lines.length > 0, lines, genStart: c.start, genEnd: c.end } };
}

function overlapRatio(a: Clip, b: Clip): number {
  const o = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  if (o <= 0) return 0;
  return o / Math.min(a.end - a.start, b.end - b.start);
}

function pickTop(list: Clip[], max: number, thr = 0.25): Clip[] {
  const sorted = [...list].sort((x, y) => y.score - x.score);
  const out: Clip[] = [];
  for (const c of sorted) {
    if (out.some((k) => overlapRatio(k, c) > thr)) continue;
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

/** Tanpa AI: pilih jendela dengan suara paling hidup, lalu potong di jeda terdekat. */
export function findHighlightsOffline(
  energy: EnergyData,
  duration: number,
  options: AnalysisOptions,
  defaults: ClipDefaults,
): Clip[] {
  const len = options.targetDur;
  if (duration <= len + 2) {
    return [makeClip(0, duration, defaults, { title: 'Seluruh video', score: 50, scoreEnergy: Math.round(meanEnergy(energy, 0, duration) * 100) })];
  }
  const hop = 2;
  const cands: Clip[] = [];
  for (let t = 0; t + len <= duration; t += hop) {
    const en = meanEnergy(energy, t, t + len);
    const sc = options.heat?.length ? en * 0.4 + (heatMean(options.heat, t, t + len) * 0.5 + heatMax(options.heat, t, t + len) * 0.5) * 0.6 : en;
    cands.push(makeClip(t, t + len, defaults, { score: Math.round(sc * 100), scoreEnergy: Math.round(sc * 100) }));
  }
  const top = pickTop(cands, options.maxClips, 0.001);
  return top
    .map((c, i) => {
      const s = nearestSilence(energy, c.start, 4) ?? c.start;
      const e = nearestSilence(energy, c.end, 4) ?? c.end;
      const start = Math.max(0, Math.min(s, e - 3));
      const end = Math.min(duration, Math.max(e, start + 3));
      return { ...c, start, end, title: `Momen ${i + 1}`, reason: 'Dipilih dari bagian dengan suara paling hidup.' };
    })
    .sort((a, b) => b.score - a.score);
}
