import { useEffect, useRef, useState } from 'react';
import { Copy, Music, Plus, RefreshCw, ScanFace, Sparkles, Trash2, Upload } from 'lucide-react';
import type { Aspect, Clip, Fit, Part, ZoomLevel } from '../../types';
import { toast, useApp, usePlayhead, useSettings, chatCred } from '../../store';
import { outDuration, partsOf, srcDuration } from '../../lib/segments';
import { dropEmptyShots, framingFresh, splitSegments } from '../../lib/framing';
import { KIND_LABEL } from '../../lib/channels';
import { seek } from '../../lib/player';
import { Field, Progress, Section, Seg, Slider, Toggle } from '../ui';
import { fmtTime } from '../../lib/utils';
import { rewriteMeta } from '../../lib/rewrite';
import { syncSubs } from '../../lib/subtitles';
import { applyHook, removeHook } from '../../lib/hook';
import { musicFiles } from '../../lib/exporter';

export function TimeInput({ label, value, onChange, max }: { label: string; value: number; onChange: (v: number) => void; max: number }) {
  const [txt, setTxt] = useState(fmtTime(value, true));
  useEffect(() => setTxt(fmtTime(value, true)), [value]);
  const commit = () => {
    const parts = txt.trim().split(':').map(Number);
    if (parts.some((n) => isNaN(n))) { setTxt(fmtTime(value, true)); return; }
    const sec = parts.reduce((acc, n) => acc * 60 + n, 0);
    onChange(Math.min(max, Math.max(0, sec)));
  };
  return (
    <Field label={label}>
      <input
        className="field tabular-nums" value={txt} inputMode="decimal"
        onChange={(e) => setTxt(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
    </Field>
  );
}

const STEPS = [10, 5, 2];

/** Atur satu bagian klip: ketik waktu, geser ±2/±5/±10 detik, atau ambil dari posisi video. */
function PartEditor({ p, max, onChange, label, onDelete, onSeek }: {
  p: Part; max: number; label: string; onChange: (p: Part) => void; onDelete?: () => void; onSeek: () => void;
}) {
  const setS = (v: number) => onChange({ s: Math.max(0, Math.min(v, p.e - 1)), e: p.e });
  const setE = (v: number) => onChange({ s: p.s, e: Math.min(max, Math.max(v, p.s + 1)) });
  const row = (which: 'Awal' | 'Akhir', v: number, apply: (v: number) => void) => (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`${which} ${label}`}>
      <span className="w-10 text-[11px] font-bold text-mute">{which}</span>
      {STEPS.map((d) => <button key={-d} type="button" className="btn btn-soft !px-1.5 !py-0.5 text-[11px] tabular-nums" onClick={() => apply(v - d)} aria-label={`${which} mundur ${d} detik`}>−{d}</button>)}
      {[...STEPS].reverse().map((d) => <button key={d} type="button" className="btn btn-soft !px-1.5 !py-0.5 text-[11px] tabular-nums" onClick={() => apply(v + d)} aria-label={`${which} maju ${d} detik`}>+{d}</button>)}
      <button type="button" className="btn btn-ghost !px-1.5 !py-0.5 text-[11px]" onClick={() => apply(usePlayhead.getState().t)} title="Pakai posisi video sekarang">dari posisi video</button>
    </div>
  );
  return (
    <div className="space-y-2 rounded-2xl border border-line p-2.5">
      <div className="flex items-center justify-between">
        <button className="text-xs font-bold text-primary hover:underline" onClick={onSeek}>{label} · {fmtTime(p.e - p.s, true)}</button>
        {onDelete && <button className="icon-btn !h-7 !w-7" aria-label={`Hapus ${label}`} onClick={onDelete}><Trash2 size={14} /></button>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TimeInput label="Mulai" value={p.s} max={p.e - 1} onChange={setS} />
        <TimeInput label="Selesai" value={p.e} max={max} onChange={setE} />
      </div>
      {row('Awal', p.s, setS)}
      {row('Akhir', p.e, setE)}
    </div>
  );
}

export function InfoPanel({ clip }: { clip: Clip }) {
  const { updateClip, project } = useApp();
  const settings = useSettings();
  const { defaults } = settings;
  const ai = chatCred(settings);
  const [busy, setBusy] = useState(false);
  const [tags, setTags] = useState(clip.hashtags.map((h) => '#' + h).join(' '));
  useEffect(() => setTags(clip.hashtags.map((h) => '#' + h).join(' ')), [clip.id, clip.hashtags.join(',')]);

  const rewrite = async () => {
    if (!project?.transcript) return;
    setBusy(true);
    try {
      const r = await rewriteMeta(ai.cred, ai.model, project.transcript, clip, project.analysis.language || defaults.language, !!project.analysis.aida);
      updateClip(clip.id, r);
      toast('Judul dan deskripsi sudah diperbarui.', 'ok');
    } catch (e) { toast((e as Error).message, 'error'); }
    setBusy(false);
  };

  const copy = async () => {
    const text = [clip.title, '', clip.description, '', clip.hashtags.map((h) => '#' + h).join(' ')].join('\n').trim();
    try { await navigator.clipboard.writeText(text); toast('Teks sudah disalin.', 'ok'); } catch { toast('Browser menolak menyalin. Salin manual saja.', 'error'); }
  };

  const canAi = !!ai.cred.key && !!project?.transcript;

  // ubah rentang lalu samakan subtitle (baris yang sudah disunting tetap)
  const setRange = (p0: Partial<Clip>) => {
    // rentang diubah manual: catatan shot kosong yang lama tidak berlaku lagi
    const patch: Partial<Clip> = { emptyOrig: null, ...p0 };
    const next = { ...clip, ...patch };
    if (project?.transcript) updateClip(clip.id, { ...patch, subs: syncSubs(project.transcript, next) });
    else updateClip(clip.id, patch);
  };
  const regenIfAuto = (extra: Part[]) => setRange({ extra });
  const setExtra = (extra: Part[]) => regenIfAuto(extra);
  const addPart = () => {
    const dur = project?.duration ?? 0;
    const last = clip.extra[clip.extra.length - 1] ?? { s: clip.start, e: clip.end };
    let s = usePlayhead.getState().t;
    // playhead masih di dalam klip: ambil 15 detik setelah bagian terakhir
    if (s >= clip.start - 0.5 && s <= last.e + 0.5) s = last.e + 1;
    s = Math.max(0, Math.min(s, dur - 2));
    regenIfAuto([...clip.extra, { s, e: Math.min(dur, s + 15) }]);
    toast('Bagian baru ditambahkan. Atur waktunya di sini atau lompat ke bagian itu di timeline.', 'info');
  };

  const toggleHook = (on: boolean) => {
    if (!on) { setRange(removeHook(clip)); toast('Hook dilepas, urutan klip kembali seperti semula.', 'info'); return; }
    const p = applyHook(clip, project?.transcript ?? null, project?.analysis.heat, project?.energy ?? null, project?.analysis.targetDur);
    if (!p) { toast('Belum ketemu momen klimaks yang pas di klip ini. Coba perpanjang klipnya dulu.', 'error'); return; }
    setRange(p);
    toast(`Hook ${fmtTime((p.end ?? 0) - (p.start ?? 0), true)} dipasang di depan, berhenti di akhir kalimat.`, 'ok');
  };

  return (
    <div>
      <Section desc="Potongan paling menarik diputar duluan supaya penonton tidak langsung scroll. Matikan kalau ingin klip berjalan urut." title="Hook di depan">
        <Toggle
          checked={!!clip.hookFront} onChange={toggleHook}
          label="Pasang hook di awal klip"
          hint={clip.hookFront
            ? 'Bagian 1 adalah hook. Awal/akhirnya bisa digeser di bawah. Matikan untuk mengembalikan urutan semula.'
            : 'Momen paling klimaks (pilihan AI, atau bagian dengan suara paling ramai) ditaruh di depan, berhenti di akhir kalimat, lalu disambung cerita sebelum kejadian.'}
        />
      </Section>

      <Section desc="Atur detik mulai dan selesai. Tombol ±2/5/10 menggeser ujung potongan dengan cepat." title="Waktu klip">
        {partsOf(clip).map((p, i) => (
          <PartEditor
            key={i} p={p} max={project?.duration ?? p.e}
            label={clip.hookFront && i === 0 ? 'Bagian 1 (hook)' : i === 0 ? 'Bagian 1' : `Bagian ${i + 1} (disambung)`}
            onSeek={() => seek(p.s)}
            onChange={(q) => (i === 0 ? setRange({ start: q.s, end: q.e }) : setExtra(clip.extra.map((x, k) => (k === i - 1 ? q : x))))}
            onDelete={i === 0 ? (clip.extra.length ? () => { const [n, ...rest] = clip.extra; setRange({ start: n.s, end: n.e, extra: rest }); } : undefined) : () => setExtra(clip.extra.filter((_, k) => k !== i - 1))}
          />
        ))}
        <button className="btn btn-soft btn-sm w-full" onClick={addPart} disabled={clip.extra.length >= 15}>
          <Plus size={14} /> Sambung bagian lain (klip lompat)
        </button>
        <p className="text-xs text-mute">
          Ketik dalam format menit:detik, misalnya 29:15, atau geser awal/akhir per 2, 5, atau 10 detik. Subtitle ikut menyesuaikan.
          Bagian tambahan diputar setelah bagian 1 dan jadi satu klip. Durasi total {fmtTime(outDuration(clip), true)}{clip.speed !== 1 ? ` (${fmtTime(srcDuration(clip), true)} sebelum diatur kecepatannya)` : ''}.
        </p>
      </Section>

      <Section
        title="Judul dan deskripsi" desc="Teks untuk kolom judul dan caption saat unggah ke TikTok, Reels, atau Shorts."
        aside={
          <div className="flex gap-1">
            <button className="icon-btn" onClick={copy} aria-label="Salin judul, deskripsi, dan tagar"><Copy size={16} /></button>
          </div>
        }
      >
        <Field label="Judul"><input className="field" value={clip.title} maxLength={120} onChange={(e) => updateClip(clip.id, { title: e.target.value })} /></Field>
        <Field label="Teks pembuka di layar" hint="Muncul di detik-detik pertama kalau kamu tambahkan lewat tab Teks.">
          <input className="field" value={clip.hook} maxLength={120} onChange={(e) => updateClip(clip.id, { hook: e.target.value })} />
        </Field>
        <Field label="Deskripsi"><textarea className="field min-h-[84px] resize-y" value={clip.description} onChange={(e) => updateClip(clip.id, { description: e.target.value })} /></Field>
        <Field label="Tagar">
          <input
            className="field" value={tags} placeholder="#kumparan #berita"
            onChange={(e) => setTags(e.target.value)}
            onBlur={() => updateClip(clip.id, { hashtags: tags.split(/[\s,]+/).map((t) => t.replace(/^#+/, '')).filter(Boolean) })}
          />
        </Field>
        <button className="btn btn-soft btn-sm w-full" disabled={!canAi || busy} onClick={rewrite}>
          <Sparkles size={15} /> {busy ? 'Menulis ulang…' : 'Tulis ulang dengan AI'}
        </button>
        {!canAi && <p className="text-xs text-mute">Butuh API key OpenAI dan proyek yang dianalisis dengan transkrip.</p>}
      </Section>

      <Section desc="Alasan AI memilih bagian ini dan skor perkiraan seberapa menarik klipnya." title="Kenapa klip ini dipilih">
        <div className="flex flex-wrap gap-2">
          <span className="chip">Skor {clip.score}</span>
          {clip.scoreAi !== null && <span className="chip">Penilaian AI {clip.scoreAi}</span>}
          <span className="chip">Energi suara {clip.scoreEnergy}</span>
          {clip.category && <span className="chip">{KIND_LABEL[clip.category]}</span>}
          {clip.heat != null && <span className="chip">Most Replayed {Math.round(clip.heat * 100)}%</span>}
          {clip.hookFront && <span className="chip">Hook di depan</span>}
        </div>
        {clip.scores && (
          <div className="grid grid-cols-3 gap-2" aria-label="Skor Hook, Flow, Value">
            {([['Hook', clip.scores.hook], ['Flow', clip.scores.flow], ['Value', clip.scores.value]] as const).map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-raised px-2 py-1.5 text-center">
                <span className="block text-[11px] font-bold text-mute">{k}</span>
                <span className="block text-lg font-extrabold tabular-nums">{v}</span>
                <span className="mt-0.5 block h-1 overflow-hidden rounded-pill bg-line"><span className="block h-full bg-primary" style={{ width: `${v}%` }} /></span>
              </div>
            ))}
          </div>
        )}
        <p className="text-sm text-mute">{clip.reason || 'Klip ini kamu buat sendiri.'}</p>
      </Section>
    </div>
  );
}

const ASPECTS: { v: Aspect; label: string; sub: string }[] = [
  { v: '9:16', label: '9:16', sub: 'Shorts, Reels' },
  { v: '1:1', label: '1:1', sub: 'Kotak' },
  { v: '4:5', label: '4:5', sub: 'Feed' },
  { v: '16:9', label: '16:9', sub: 'Lebar' },
  { v: 'asli', label: 'Asli', sub: 'Tanpa ubah' },
];

const LOOKS: { name: string; b: number; c: number; s: number }[] = [
  { name: 'Normal', b: 0, c: 1, s: 1 },
  { name: 'Cerah', b: 0.06, c: 1.08, s: 1.2 },
  { name: 'Hangat', b: 0.03, c: 1.05, s: 1.15 },
  { name: 'Sinematik', b: -0.04, c: 1.2, s: 0.9 },
  { name: 'Pudar', b: 0.05, c: 0.88, s: 0.75 },
  { name: 'Hitam putih', b: 0, c: 1.1, s: 0 },
];

export function FramePanel({ clip }: { clip: Clip }) {
  const { updateClip, framingBusy, ensureFraming, file } = useApp();
  const set = (p: Partial<Clip>) => updateClip(clip.id, p);
  const busy = framingBusy?.id === clip.id ? framingBusy : null;
  const fresh = framingFresh(clip);
  return (
    <div>
      <Section desc="Ukuran layar hasil akhir. 9:16 untuk TikTok, Reels, dan Shorts." title="Rasio video">
        <div className="grid grid-cols-5 gap-1.5">
          {ASPECTS.map((a) => (
            <button
              key={a.v} onClick={() => set({ aspect: a.v })} aria-pressed={clip.aspect === a.v}
              className={`rounded-2xl border px-1 py-2 text-center transition-colors ${clip.aspect === a.v ? 'border-brand bg-brand-soft text-brand-ink dark:bg-raised dark:text-ink' : 'border-line hover:bg-raised'}`}
            >
              <span className="block text-sm font-extrabold">{a.label}</span>
              <span className="block text-[10px] leading-tight text-mute">{a.sub}</span>
            </button>
          ))}
        </div>
        {clip.aspect !== 'asli' && (
          <>
            <Field label="Cara mengisi bingkai">
              <Seg<Fit> value={clip.fit} onChange={(v) => set({ fit: v })} options={[
                { v: 'fokus', label: 'Fokus narasumber', title: 'Bingkai otomatis mengikuti orang yang sedang bicara' },
                { v: 'blur', label: 'Latar blur' }, { v: 'crop', label: 'Potong' }, { v: 'fit', label: 'Bar hitam' },
              ]} />
            </Field>
            {clip.fit === 'fokus' && (
              <div className="space-y-2 rounded-2xl bg-raised px-3 py-2.5 text-xs">
                <p className="flex items-center gap-1.5 font-bold"><ScanFace size={14} className="text-primary" />
                  {busy ? `Mencari wajah dan siapa yang bicara… ${Math.round(busy.ratio * 100)}%`
                    : !fresh ? 'Belum dianalisis. Akan dianalisis otomatis.'
                    : clip.framing.status === 'failed' ? 'Deteksi wajah gagal, memakai posisi manual.'
                    : `Siap: ${clip.framing.keys.length} titik bingkai, ${clip.framing.keys.filter((k) => k.cut).length} pergantian kamera.`}
                </p>
                {busy && <Progress value={busy.ratio} />}
                <p className="text-mute">Bingkai mengikuti narasumber yang sedang bicara dan bergeser halus saat pembicara berganti. Saat kamera berganti, bingkai ikut pindah langsung.</p>
                <button className="btn btn-soft btn-sm w-full" disabled={!!framingBusy || !file} onClick={() => ensureFraming(clip.id, true)}>
                  <RefreshCw size={14} /> Analisis ulang
                </button>
              </div>
            )}
            {clip.fit === 'crop' && (
              <>
                <Slider label="Posisi mendatar" value={clip.posX} min={0} max={1} step={0.01} onChange={(v) => set({ posX: v })} format={(v) => `${Math.round(v * 100)}%`} hint="Atau geser langsung di pratinjau." />
                <Slider label="Posisi tegak" value={clip.posY} min={0} max={1} step={0.01} onChange={(v) => set({ posY: v })} format={(v) => `${Math.round(v * 100)}%`} />
              </>
            )}
          </>
        )}
      </Section>

      {clip.fit === 'fokus' && (
        <Section desc="Buang bagian video yang tidak menampilkan narasumber, misalnya layar kosong atau b-roll." title="Shot tanpa orang">
          <Toggle
            checked={!!clip.skipEmpty}
            onChange={(v) => {
              if (!v) { set({ skipEmpty: false, ...(clip.emptyOrig ?? {}), emptyOrig: null }); return; }
              const patch = framingFresh(clip) ? dropEmptyShots({ ...clip, skipEmpty: true }) : null;
              set({ skipEmpty: true, ...(patch ?? {}) });
              if (framingFresh(clip) && !patch) toast('Semua shot di klip ini sudah ada orangnya.', 'info');
            }}
            label="Buang shot yang tidak ada orang/narasumbernya"
            hint={clip.emptyOrig
              ? `${Math.max(0, srcDuration({ ...clip, ...clip.emptyOrig }) - srcDuration(clip)).toFixed(1)} detik shot kosong sudah dibuang. Matikan untuk mengembalikannya.`
              : 'Dicek setelah analisis wajah: shot kosong (gambar ruangan, grafis, layar) minimal 0,8 detik dipotong dari klip.'}
          />
        </Section>
      )}

      {clip.aspect === '9:16' && clip.fit === 'fokus' && (
        <Section desc="Saat dua orang bicara bergantian, tampilkan keduanya atas dan bawah." title="Layar terbagi 2 orang">
          <Toggle
            checked={!!clip.split} onChange={(v) => set({ split: v })}
            label="Bagi layar atas-bawah saat dua orang terlihat"
            hint={clip.split
              ? (splitSegments(clip).length ? `Aktif di ${splitSegments(clip).length} bagian klip ini (orang kiri di atas, kanan di bawah).` : 'Belum ada shot dua orang yang terdeteksi di klip ini, jadi bingkai tetap mengikuti yang bicara.')
              : 'Untuk podcast/wawancara dengan dua orang dalam satu shot.'}
          />
        </Section>
      )}

      <p className="pt-3 text-xs text-mute">Zoom halus, efek zoom/goyang/kilat, dan transisi ada di tab Efek.</p>

      <Section desc="Percepat atau perlambat seluruh klip." title="Kecepatan">
        <Seg<number> value={clip.speed} onChange={(v) => set({ speed: v })} options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => ({ v, label: `${v}x` }))} />
        <p className="text-xs text-mute">Subtitle dan teks ikut menyesuaikan.</p>
      </Section>

      <Section desc="Terang, kontras, dan saturasi gambar." title="Warna">
        <div className="flex flex-wrap gap-1.5">
          {LOOKS.map((l) => (
            <button
              key={l.name} className="chip hover:brightness-95"
              onClick={() => set({ brightness: l.b, contrast: l.c, saturation: l.s })}
            >{l.name}</button>
          ))}
        </div>
        <Slider label="Kecerahan" value={clip.brightness} min={-0.3} max={0.3} step={0.01} onChange={(v) => set({ brightness: v })} format={(v) => v.toFixed(2)} />
        <Slider label="Kontras" value={clip.contrast} min={0.6} max={1.5} step={0.01} onChange={(v) => set({ contrast: v })} format={(v) => v.toFixed(2)} />
        <Slider label="Saturasi" value={clip.saturation} min={0} max={2} step={0.01} onChange={(v) => set({ saturation: v })} format={(v) => v.toFixed(2)} />
      </Section>
    </div>
  );
}

export function AudioPanel({ clip }: { clip: Clip }) {
  const { updateClip } = useApp();
  const set = (p: Partial<Clip>) => updateClip(clip.id, p);
  const input = useRef<HTMLInputElement>(null);
  const missing = clip.musicName && !musicFiles.has(clip.id);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 60e6) { toast('File musik terlalu besar. Pakai yang di bawah 60 MB.', 'error'); return; }
    musicFiles.set(clip.id, f);
    set({ musicName: f.name });
  };

  return (
    <div>
      <Section desc="Volume suara asli dan penyamaan volume supaya tidak naik turun." title="Suara video">
        <Slider label="Volume" value={clip.volume} min={0} max={2} step={0.05} onChange={(v) => set({ volume: v })} format={(v) => `${Math.round(v * 100)}%`} hint="Di atas 100% hanya terdengar pada hasil ekspor, bukan di pratinjau." />
        <Toggle checked={clip.normalize} onChange={(v) => set({ normalize: v })} label="Ratakan volume suara" hint="Membantu kalau pembicara kadang pelan, kadang keras." />
      </Section>
      <Section desc="Suara dan gambar masuk atau keluar perlahan di awal dan akhir klip." title="Fade">
        <Slider label="Masuk perlahan (suara dan gambar)" value={clip.fadeIn} min={0} max={3} step={0.1} onChange={(v) => set({ fadeIn: v })} format={(v) => `${v.toFixed(1)} dtk`} />
        <Slider label="Keluar perlahan" value={clip.fadeOut} min={0} max={3} step={0.1} onChange={(v) => set({ fadeOut: v })} format={(v) => `${v.toFixed(1)} dtk`} />
      </Section>
      <Section desc="Tambahkan musik pelan di belakang suara narasumber." title="Musik latar">
        {clip.musicName ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-2xl bg-raised px-3 py-2 text-sm font-bold">
              <Music size={16} className="shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">{clip.musicName}</span>
              <button className="icon-btn !h-7 !w-7" aria-label="Hapus musik" onClick={() => { musicFiles.delete(clip.id); set({ musicName: null }); }}><Trash2 size={15} /></button>
            </div>
            {missing && <p className="text-xs font-bold text-hot">File musiknya belum dimuat ulang sejak halaman dibuka. Pilih lagi supaya ikut terekspor.</p>}
            <Slider label="Volume musik" value={clip.musicVolume} min={0} max={1} step={0.01} onChange={(v) => set({ musicVolume: v })} format={(v) => `${Math.round(v * 100)}%`} />
          </div>
        ) : null}
        <input ref={input} type="file" accept="audio/*" className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        <button className="btn btn-soft btn-sm w-full" onClick={() => input.current?.click()}><Upload size={15} /> {clip.musicName ? 'Ganti musik' : 'Tambah musik'}</button>
        <p className="text-xs text-mute">Musik diulang otomatis sampai klip selesai. Pastikan kamu punya hak memakainya.</p>
      </Section>
    </div>
  );
}
