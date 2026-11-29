import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FileVideo, Film, Trash2, UploadCloud, X } from 'lucide-react';
import { aiReady, useApp, useSettings } from '../store';
import type { AnalysisOptions, ChannelId, ClipFormat, ClipKind, ContentStyle, Project } from '../types';
import { FORMATS } from '../lib/clipDefaults';
import { CHANNEL_LIST, KIND_LABEL } from '../lib/channels';
import { deleteProject, listProjects } from '../lib/storage';
import { fmtBytes, fmtDur } from '../lib/utils';
import { Field, Seg, Slider, Toggle } from '../components/ui';

export const LANGS: [string, string][] = [
  ['id', 'Indonesia'], ['en', 'Inggris'], ['jw', 'Jawa'], ['su', 'Sunda'], ['ms', 'Melayu'], ['ar', 'Arab'], ['zh', 'Mandarin'],
  ['ja', 'Jepang'], ['ko', 'Korea'], ['es', 'Spanyol'], ['fr', 'Prancis'], ['de', 'Jerman'], ['nl', 'Belanda'], ['hi', 'Hindi'],
  ['th', 'Thai'], ['vi', 'Vietnam'], ['auto', 'Deteksi otomatis'],
];

export const STYLES: [ContentStyle, string][] = [
  ['podcast', 'Podcast / obrolan'], ['wawancara', 'Wawancara'], ['berita', 'Berita / liputan'], ['tutorial', 'Tutorial'],
  ['webinar', 'Webinar / presentasi'], ['vlog', 'Vlog'], ['gaming', 'Gaming'],
];

function Step(p: { n: number; title: string; desc: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-3xl border border-line p-4">
      <div className="flex gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary text-xs font-extrabold text-primary-ink">{p.n}</span>
        <div>
          <h2 className="font-extrabold">{p.title}</h2>
          <p className="text-xs leading-relaxed text-mute">{p.desc}</p>
        </div>
      </div>
      {p.children}
    </section>
  );
}

const FEATURES: [string, string][] = [
  ['Pilih momen otomatis', 'AI mencari bagian paling penting, lucu, atau layak dikutip dan memberi skor.'],
  ['Fokus narasumber', 'Bingkai 9:16 mengikuti wajah yang sedang bicara. Dua orang bisa dibagi atas dan bawah.'],
  ['Hook pembuka', 'Potongan paling seru ditaruh di depan dan berhenti di akhir kalimat.'],
  ['Subtitle per kata', 'Teks muncul kata demi kata dan otomatis menghindari wajah.'],
  ['5 template siap pakai', 'Berita, Receh, Quote, Haru, Tips. Disesuaikan dengan isi klip, atau tetap pakai editan awal.'],
  ['Efek dan transisi', 'Zoom, goyang, kilat, hitam putih, bar progres, plus logo dan endtag channel.'],
];

function SetupPanel() {
  const { pending, clearPending, startAnalysis } = useApp();
  const settings = useSettings();
  const { defaults: d } = settings;
  const ready = aiReady(settings);
  const go = useApp((s) => s.go);
  const [opts, setOpts] = useState<AnalysisOptions>({
    targetDur: d.targetDur, maxClips: d.maxClips, contentStyle: d.contentStyle, language: d.language, useAi: ready,
    kinds: d.kinds?.length ? d.kinds : ['penting', 'humor', 'quote'],
    allowJump: d.allowJump ?? true,
    channel: d.channel === undefined ? 'tekno' : d.channel,
    format: d.format ?? (d.aspect === '9:16' && d.fit === 'blur' ? 'blur' : 'face'),
    split: d.split ?? false,
    hookFront: d.hookFront ?? false,
    aida: d.aida ?? false,
    compile: false,
    focus: '',
  });
  const setDefaults = useSettings((x) => x.setDefaults);
  if (!pending) return null;
  const set = (p: Partial<AnalysisOptions>) => setOpts((o) => ({ ...o, ...p }));
  const toggleKind = (k: ClipKind) => set({ kinds: opts.kinds.includes(k) ? opts.kinds.filter((x) => x !== k) : [...opts.kinds, k] });
  const start = () => {
    setDefaults({ kinds: opts.kinds, allowJump: opts.allowJump, channel: opts.channel, format: opts.format, split: opts.split, hookFront: opts.hookFront, aida: opts.aida });
    startAnalysis({ ...opts, kinds: opts.kinds.length ? opts.kinds : ['penting'] });
  };
  const minutes = pending.duration / 60;
  const cost = minutes * 0.006;

  return (
    <div className="card mx-auto max-w-3xl overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line bg-raised/60 px-5 py-3">
        <FileVideo size={20} className="shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{pending.file.name}</p>
          <p className="text-xs text-mute">{fmtDur(pending.duration)} · {pending.w}×{pending.h} · {fmtBytes(pending.file.size)}</p>
        </div>
        <button className="icon-btn" onClick={clearPending} aria-label="Ganti video"><X size={18} /></button>
      </div>

      <div className="space-y-4 p-5">
        <Step n={1} title="Cara memilih momen" desc="AI membaca seluruh ucapan lalu memilih bagian paling menarik. Tanpa AI, klip dipilih dari bagian yang suaranya paling ramai.">
          <Seg<'ai' | 'tanpa'> label="Cara memilih momen" value={opts.useAi ? 'ai' : 'tanpa'} onChange={(v) => set({ useAi: v === 'ai' })} options={[
            { v: 'ai', label: 'Pakai AI (transkrip + penilaian)' }, { v: 'tanpa', label: 'Tanpa AI (dari suara saja)' },
          ]} />
          {opts.useAi && !ready && (
            <p className="flex flex-wrap items-center gap-2 rounded-2xl bg-hot-soft px-3 py-2 text-sm font-semibold text-hot dark:bg-raised">
              API key OpenAI belum diisi.
              <button className="btn btn-hot btn-sm" onClick={() => go('pengaturan')}>Isi di Pengaturan</button>
            </p>
          )}
          {!opts.useAi && (
            <p className="rounded-2xl bg-raised px-3 py-2 text-sm text-mute">
              Klip dipilih dari bagian yang suaranya paling hidup. Tidak ada transkrip, jadi subtitle otomatis dan judul dari AI tidak tersedia.
            </p>
          )}
        </Step>
        <Step n={2} title="Isi video" desc="Bantu AI memahami videomu supaya potongannya pas dan transkripnya akurat.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Jenis tayangan">
              <select className="field" value={opts.contentStyle} onChange={(e) => set({ contentStyle: e.target.value as ContentStyle })}>
                {STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="Bahasa yang diucapkan">
              <select className="field" value={opts.language} onChange={(e) => set({ language: e.target.value })}>
                {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          </div>
          {opts.useAi && (
            <div>
              <span className="lbl">Mau ngeklip momen yang seperti apa?</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jenis momen">
                {(Object.keys(KIND_LABEL) as ClipKind[]).map((k) => (
                  <button
                    key={k} type="button" aria-pressed={opts.kinds.includes(k)} onClick={() => toggleKind(k)}
                    className={`btn btn-sm ${opts.kinds.includes(k) ? 'btn-primary' : 'btn-soft'}`}
                  >{KIND_LABEL[k]}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-mute">Boleh pilih lebih dari satu. Tiap klip diberi label jenisnya, misalnya “Receh” untuk momen lucu.</p>
            </div>
          )}
          {opts.useAi && (
            <Field label="Fokus momen (opsional)" hint="Minta AI mencari momen tertentu, misalnya “semua momen dia bahas AI” atau “momen paling lucu”.">
              <textarea
                className="field" rows={2} maxLength={400} placeholder="Kosongkan kalau mau dipilihkan otomatis"
                value={opts.focus} onChange={(e) => set({ focus: e.target.value })}
              />
            </Field>
          )}
        </Step>
        <Step n={3} title="Bentuk hasil" desc="Ukuran layar, channel, jumlah, dan durasi klip yang ingin dibuat.">
          <div>
            <span className="lbl">Format klip</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="group" aria-label="Format klip">
              {FORMATS.map((f) => (
                <button
                  key={f.v} type="button" aria-pressed={opts.format === f.v} title={f.hint} onClick={() => set({ format: f.v as ClipFormat })}
                  className={`rounded-2xl border px-3 py-2 text-left transition-colors ${opts.format === f.v ? 'border-primary bg-primary text-white' : 'border-line bg-surface hover:bg-raised'}`}
                >
                  <span className="block text-sm font-extrabold">{f.label}</span>
                  <span className={`block text-[11px] leading-snug ${opts.format === f.v ? 'text-white/80' : 'text-mute'}`}>{f.hint}</span>
                </button>
              ))}
            </div>
          </div>
          {opts.format === 'face' && (
            <Toggle
              checked={!!opts.split} onChange={(v) => set({ split: v })}
              label="Bagi layar atas-bawah saat ada 2 orang"
              hint="Untuk podcast/wawancara: kalau dua orang terlihat dalam satu shot, layar dibagi dua (atas dan bawah). Kalau mati, bingkai tetap mengikuti yang sedang bicara seperti biasa."
            />
          )}
          <Field label="Channel">
            <select className="field" value={opts.channel ?? ''} onChange={(e) => set({ channel: (e.target.value || null) as ChannelId | null })}>
              {CHANNEL_LIST.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="">Tanpa channel</option>
            </select>
          </Field>
          <p className="-mt-3 text-xs text-mute">Logo, endtag, kredit aset, dan gaya subtitle mengikuti guideline channel.</p>
          {opts.useAi && (
            <div>
              <span className="lbl">Hasil</span>
              <Seg<'pisah' | 'kompilasi'> label="Hasil" value={opts.compile ? 'kompilasi' : 'pisah'} onChange={(v) => set({ compile: v === 'kompilasi' })} options={[
                { v: 'pisah', label: 'Beberapa klip terpisah' }, { v: 'kompilasi', label: 'Gabung jadi 1 klip (kompilasi)' },
              ]} />
            </div>
          )}
          {opts.useAi && opts.compile && (
            <p className="-mt-3 text-xs text-mute">Potongan-potongan pendek yang cocok dijahit urut waktu jadi satu video sepanjang durasi di bawah. Tiap potongan tetap bisa diatur di editor.</p>
          )}
          <div>
            <span className="lbl">{opts.compile ? 'Durasi total kompilasi' : 'Durasi tiap klip'}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Seg<number> value={opts.targetDur} onChange={(v) => set({ targetDur: v })} options={[15, 30, 45, 60, 90].map((v) => ({ v, label: `${v} dtk` }))} />
              <input
                type="number" min={8} max={300} className="field !w-24" value={opts.targetDur} aria-label="Durasi kustom dalam detik"
                onChange={(e) => set({ targetDur: Math.max(8, Math.min(300, Number(e.target.value) || 45)) })}
              />
            </div>
          </div>
          {!opts.compile && <Slider label="Jumlah klip maksimal" value={opts.maxClips} min={1} max={20} onChange={(v) => set({ maxClips: v })} />}
        </Step>
        {opts.useAi && (
          <Step n={4} title="Pembuka dan alur cerita" desc="Atur cara klip dimulai supaya penonton tidak langsung menggulir. Semua bisa diubah lagi di editor.">
            {opts.useAi && !opts.compile && (
              <Toggle
                checked={!!opts.hookFront} onChange={(v) => set({ hookFront: v })}
                label="Hook di depan"
                hint="Potongan paling klimaks (sekitar 3 sampai 8 detik, berhenti di akhir kalimat) ditaruh di awal, lalu disambung cerita sebelum kejadian, supaya penonton langsung berhenti menggulir."
              />
            )}
            {opts.useAi && (
              <Toggle
                checked={!!opts.aida} onChange={(v) => set({ aida: v })}
                label="Judul hook gaya AIDA di 3 detik awal"
                hint="AI menulis judul hook yang memancing rasa penasaran dan menampilkannya di awal klip. Bisa diubah atau dimatikan di editor."
              />
            )}
            {opts.useAi && !opts.compile && !opts.hookFront && (
              <Toggle
                checked={opts.allowJump} onChange={(v) => set({ allowJump: v })}
                label="Boleh gabung bagian yang berjauhan jadi satu klip"
                hint="Misalnya 29:15–29:30 disambung dengan 35:10–35:25 kalau isinya satu cerita."
              />
            )}
          </Step>
        )}
        {opts.useAi && (
          <p className="text-xs text-mute">
            Perkiraan biaya transkripsi sekitar US${cost.toFixed(2)} untuk {fmtDur(pending.duration)} audio, belum termasuk biaya model untuk memilih momen. Dibebankan ke akun OpenAI-mu.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={clearPending}>Ganti video</button>
          <button className="btn btn-primary" disabled={opts.useAi && !ready} onClick={start}>Mulai analisis</button>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  const { pickFile, pending, openProject, converting } = useApp();
  const [over, setOver] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const refresh = () => listProjects().then(setProjects);
  useEffect(() => { refresh(); }, []);

  const onFile = (f?: File | null) => {
    if (!f) return;
    if (!f.type.startsWith('video/') && !/\.(mkv|mov|mp4|webm|avi|m4v)$/i.test(f.name)) return;
    pickFile(f);
  };

  return (
    <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:py-14">
      {!pending ? (
        <>
          <div className="mx-auto max-w-3xl">
            <h1 className="text-4xl font-extrabold leading-[1.1] tracking-tight text-primary sm:text-5xl">
              Dari video panjang jadi klip yang siap tayang.
            </h1>
            <p className="mt-4 max-w-xl text-lg text-mute">
              Taruh videonya, biarkan bagian yang paling menarik dipilih otomatis, lalu rapikan sendiri sebelum diunduh.
            </p>
          </div>

          <div
            className={`mx-auto mt-8 max-w-3xl rounded-[2.5rem] border-2 border-dashed px-6 py-14 text-center transition-colors ${over ? 'border-brand bg-brand-soft dark:bg-raised' : 'border-brand/50 bg-surface'}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files?.[0]); }}
          >
            <div className="relative mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand text-white">
              <UploadCloud size={30} />
              <span className="absolute -right-0.5 -top-0.5 h-4 w-4 rounded-full bg-hot ring-4 ring-surface" />
            </div>
            {converting && (
              <div className="mx-auto mb-4 max-w-sm rounded-2xl bg-raised px-4 py-3 text-left" role="status">
                <p className="truncate text-sm font-bold">{converting.msg}: {converting.name}</p>
                <div className="mt-2 h-2 overflow-hidden rounded-pill bg-line"><div className="h-full bg-primary transition-all" style={{ width: `${Math.round(converting.ratio * 100)}%` }} /></div>
              </div>
            )}
            <p className="text-xl font-extrabold">Tarik video ke sini</p>
            <p className="mt-1 text-sm text-mute">MP4, MOV, WebM, MKV, atau AVI. Tidak ada batas ukuran dari kami.</p>
            <input ref={input} type="file" accept="video/*,.mkv,.avi,.mov" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
            <button className="btn btn-primary mt-5 !px-6 !py-2.5" onClick={() => input.current?.click()}>Pilih dari komputer</button>
            <p className="mt-5 text-xs text-mute">Videomu diproses di perangkat ini dan tidak diunggah ke server mana pun. Hanya audio yang dikirim ke OpenAI untuk dijadikan teks.</p>
          </div>

          <ol className="mx-auto mt-10 grid max-w-3xl gap-4 text-sm sm:grid-cols-3">
            {[
              ['Pilih video', 'Rekaman podcast, wawancara, siaran langsung, atau liputan.'],
              ['Biarkan dipilihkan', 'Ucapan disalin jadi teks, lalu momen yang paling kuat ditandai lengkap dengan judul.'],
              ['Rapikan lalu unduh', 'Atur bingkai, subtitle, teks, dan logo. Ekspor satu per satu atau semuanya sekaligus.'],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-raised text-xs font-extrabold text-primary">{i + 1}</span>
                <span><b className="block">{t}</b><span className="text-mute">{d}</span></span>
              </li>
            ))}
          </ol>

          <section className="mx-auto mt-12 max-w-3xl">
            <h2 className="mb-3 text-lg font-extrabold">Yang bisa dilakukan</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(([t, d]) => (
                <li key={t} className="rounded-2xl border border-line bg-surface p-3 text-sm">
                  <b className="block">{t}</b><span className="text-mute">{d}</span>
                </li>
              ))}
            </ul>
          </section>

          {projects.length > 0 && (
            <section className="mx-auto mt-14 max-w-3xl">
              <h2 className="mb-3 text-lg font-extrabold">Proyek sebelumnya</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface">
                {projects.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <Film size={18} className="shrink-0 text-primary" />
                    <button className="min-w-0 flex-1 text-left" onClick={() => openProject(p)}>
                      <span className="block truncate font-bold">{p.name}</span>
                      <span className="block text-xs text-mute">{new Date(p.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })} · {fmtDur(p.duration)} · {p.clips.length} klip</span>
                    </button>
                    <button className="btn btn-soft btn-sm" onClick={() => openProject(p)}>Buka</button>
                    <button
                      className="icon-btn hover:!text-hot" aria-label={`Hapus ${p.name}`}
                      onClick={async () => { if (confirm(`Hapus proyek “${p.name}”?`)) { await deleteProject(p.id); refresh(); } }}
                    ><Trash2 size={16} /></button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        <SetupPanel />
      )}
    </div>
  );
}
