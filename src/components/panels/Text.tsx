import { useRef, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2, Type, Upload, X } from 'lucide-react';
import type { ChannelId, Clip, Corner, FontKey, HookStyle, NameTag, Placement, SubLine, SubPosition, SubStyleName, TextOverlay } from '../../types';
import { CHANNEL_LIST, channelPatch } from '../../lib/channels';
import { toast, useApp, usePlayhead, useSettings } from '../../store';
import { ColorInput, Field, Section, Seg, Slider, Toggle } from '../ui';
import { FONT_FILES, hookDurOf, regenSubs, replaceWordEverywhere, updateLineText } from '../../lib/subtitles';
import { builtinPresets, presetOf, sameLook, subsWithPreset, type CaptionPreset } from '../../lib/presets';
import { fmtTime, uid } from '../../lib/utils';
import { seek } from '../../lib/player';
import { outDuration, partsOf, srcToOut } from '../../lib/segments';

const STYLES: { v: SubStyleName; label: string }[] = [
  { v: 'dinamis', label: 'Dinamis' }, { v: 'caption', label: 'Caption' }, { v: 'karaoke', label: 'Karaoke' },
  { v: 'kotak', label: 'Kotak' }, { v: 'garis', label: 'Garis' }, { v: 'minimal', label: 'Minimal' },
  { v: 'sorot', label: 'Sorot geser' },
];

const PLACES: { v: Placement; label: string }[] = [
  { v: 'auto', label: 'Otomatis' }, { v: 'kiri', label: 'Kiri' }, { v: 'kanan', label: 'Kanan' },
  { v: 'atas', label: 'Atas' }, { v: 'tengah', label: 'Tengah' }, { v: 'bawah', label: 'Bawah' },
];

export function SubtitlePanel({ clip }: { clip: Clip }) {
  const { updateClip, project } = useApp();
  const tr = project?.transcript ?? null;
  const subs = clip.subs;
  const set = (p: Partial<typeof subs>) => updateClip(clip.id, { subs: { ...subs, ...p } });

  const regen = () => updateClip(clip.id, { subs: { ...regenSubs(tr, clip), enabled: true } });
  const outOfRange = subs.lines.length > 0 && (clip.start < subs.genStart - 0.05 || clip.end > subs.genEnd + 0.05 || partsOf(clip).slice(1).some((p) => !subs.lines.some((l) => l.e > p.s && l.s < p.e)));

  const changeMax = (v: number) => {
    if (tr && !subs.edited) updateClip(clip.id, { subs: { ...regenSubs(tr, { ...clip, subs: { ...subs, maxWords: v } }), maxWords: v } });
    else set({ maxWords: v });
  };

  const visible = subs.lines.filter((l) => partsOf(clip).some((p) => l.e > p.s && l.s < p.e));

  // preset gaya caption
  const { capPresets = [], set: setSettings } = useSettings();
  const presets = builtinPresets(clip.channel);
  const applyPreset = (p: CaptionPreset) => updateClip(clip.id, { subs: subsWithPreset(clip, p, tr) });
  const [naming, setNaming] = useState<string | null>(null);
  const savePreset = () => {
    const name = (naming ?? '').trim();
    if (!name) return;
    setSettings({ capPresets: [...capPresets, presetOf(subs, name, uid())] });
    setNaming(null);
    toast(`Preset “${name}” disimpan dan bisa dipakai di klip lain.`, 'ok');
  };

  // koreksi kata di semua baris
  const [fixFrom, setFixFrom] = useState('');
  const [fixTo, setFixTo] = useState('');
  const fixAll = () => {
    const r = replaceWordEverywhere(subs.lines, fixFrom, fixTo);
    if (!r.count) { toast(`Kata “${fixFrom}” tidak ditemukan.`, 'info'); return; }
    set({ lines: r.lines, edited: true });
    toast(`${r.count} kata diganti.`, 'ok');
    setFixFrom(''); setFixTo('');
  };

  const editLine = (l: SubLine, text: string) =>
    set({ lines: subs.lines.map((x) => (x.id === l.id ? updateLineText(x, text) : x)), edited: true });
  const delLine = (l: SubLine) => set({ lines: subs.lines.filter((x) => x.id !== l.id), edited: true });
  const addLine = () => {
    const t = Math.max(clip.start, Math.min(clip.end - 2, usePlayhead.getState().t));
    const line: SubLine = { id: uid(), s: t, e: Math.min(clip.end, t + 2.5), text: 'Teks baru' };
    line.words = [{ w: 'Teks', s: line.s, e: line.s + 1 }, { w: 'baru', s: line.s + 1, e: line.e }];
    set({ lines: [...subs.lines, line].sort((a, b) => a.s - b.s), edited: true, enabled: true });
  };

  return (
    <div>
      <Section desc="Teks ucapan narasumber yang muncul per kata di layar." title="Subtitle">
        <Toggle
          checked={subs.enabled} label="Tampilkan subtitle"
          onChange={(v) => {
            if (v && !subs.lines.length && tr) regen(); else set({ enabled: v });
          }}
        />
        {!tr && <p className="text-xs text-mute">Proyek ini dianalisis tanpa AI, jadi belum ada transkrip. Kamu tetap bisa menambah baris subtitle sendiri.</p>}
        {outOfRange && !subs.edited && tr && (
          <button className="btn btn-soft btn-sm w-full" onClick={regen}><RefreshCw size={14} /> Rentang klip berubah, buat ulang teks</button>
        )}
        {outOfRange && subs.edited && (
          <p className="rounded-2xl bg-hot-soft px-3 py-2 text-xs font-bold text-hot">Rentang klip sudah melewati teks yang dibuat sebelumnya. Klik “Buat ulang” di bawah (suntingan manual akan hilang).</p>
        )}
      </Section>

      <Section desc="Gaya caption siap pakai. Sekali klik mengganti font, warna, dan cara kata muncul." title={clip.channel ? 'Preset caption (guideline channel)' : 'Preset caption'}>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Preset caption">
          {[...presets, ...capPresets].map((p) => {
            const on = sameLook(subs, p);
            const mine = !p.id.startsWith('tekno-') && !p.id.startsWith('umum-');
            return (
              <span key={p.id} className="relative">
                <button
                  type="button" aria-pressed={on} onClick={() => applyPreset(p)}
                  className={`w-full rounded-2xl border px-2 py-2 text-left transition-colors ${on ? 'border-primary bg-primary text-white' : 'border-line bg-surface hover:bg-raised'}`}
                >
                  <span className="block truncate text-[13px] font-extrabold" style={{ fontFamily: FONT_FILES[p.font].css }}>
                    {p.uppercase ? p.name.toLocaleUpperCase('id-ID') : p.name}
                  </span>
                  <span className={`flex items-center gap-1 text-[10px] ${on ? 'text-white/80' : 'text-mute'}`}>
                    <span className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-black/20" style={{ background: p.style === 'karaoke' || p.style === 'caption' || p.style === 'sorot' ? p.hlColor : p.color }} />
                    {FONT_FILES[p.font].label} · {p.maxWords} kata
                  </span>
                </button>
                {mine && (
                  <button
                    type="button" className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-raised text-mute ring-1 ring-line hover:text-hot"
                    aria-label={`Hapus preset ${p.name}`} onClick={() => setSettings({ capPresets: capPresets.filter((x) => x.id !== p.id) })}
                  ><X size={11} /></button>
                )}
              </span>
            );
          })}
        </div>
        {naming === null ? (
          <button className="btn btn-ghost btn-sm" onClick={() => setNaming('')}><Save size={14} /> Simpan tampilan ini jadi preset</button>
        ) : (
          <div className="flex gap-2">
            <input className="field" autoFocus placeholder="Nama preset" value={naming} maxLength={30} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') savePreset(); if (e.key === 'Escape') setNaming(null); }} />
            <button className="btn btn-primary btn-sm shrink-0" onClick={savePreset} disabled={!naming.trim()}>Simpan</button>
          </div>
        )}
      </Section>

      <Section desc="Atur font, ukuran, warna sorotan, posisi, dan huruf kapital." title="Tampilan">
        <Field label="Gaya">
          <div className="grid grid-cols-3 gap-1.5">
            {STYLES.map((o) => (
              <button key={o.v} className={`btn btn-sm ${subs.style === o.v ? 'btn-primary' : 'btn-soft'}`} aria-pressed={subs.style === o.v} onClick={() => set({ style: o.v })}>{o.label}</button>
            ))}
          </div>
        </Field>
        {subs.style === 'dinamis' && (
          <p className="text-xs text-mute">Kata muncul satu per satu mengikuti ucapan. Ukuran huruf menyesuaikan panjang kalimat: kalimat pendek tampil besar, kalimat panjang dipecah jadi beberapa baris.</p>
        )}
        {subs.style === 'caption' && (
          <p className="text-xs text-mute">Subtitle kecil di sepertiga bawah dengan satu kata kunci disorot kotak.</p>
        )}
        {subs.style === 'sorot' && (
          <p className="text-xs text-mute">Gaya video referensi: satu baris kapital di sepertiga bawah, kotak sorotan bersudut bulat bergeser ke kata yang sedang diucapkan.</p>
        )}
        <Toggle checked={subs.uppercase} onChange={(v) => set({ uppercase: v })} label="Huruf kapital semua" />
        <Field label="Huruf">
          <Seg<FontKey> value={subs.font} onChange={(v) => set({ font: v })} options={(Object.keys(FONT_FILES) as FontKey[]).map((k) => ({ v: k, label: FONT_FILES[k].label }))} />
        </Field>
        {subs.style === 'dinamis' || subs.style === 'caption' || subs.style === 'sorot' ? (
          <Field label="Posisi" hint={subs.placement === 'auto' ? 'Otomatis: ditaruh di ruang kosong di samping narasumber dan berpindah-pindah tiap kalimat. Bisa diatur per baris di bawah.' : undefined}>
            <select className="field" value={subs.placement} onChange={(e) => set({ placement: e.target.value as Placement })}>
              {PLACES.map((p) => <option key={p.v} value={p.v}>{p.label}</option>)}
            </select>
          </Field>
        ) : (
          <Field label="Posisi"><Seg<SubPosition> value={subs.position} onChange={(v) => set({ position: v })} options={[{ v: 'atas', label: 'Atas' }, { v: 'tengah', label: 'Tengah' }, { v: 'bawah', label: 'Bawah' }]} /></Field>
        )}
        <Slider
          label={subs.style === 'dinamis' ? 'Ukuran huruf dasar' : 'Ukuran huruf'} value={subs.size} min={3} max={11} step={0.1}
          onChange={(v) => set({ size: v })} format={(v) => v.toFixed(1)}
          hint={subs.style === 'dinamis' ? 'Ukuran tiap baris tetap disesuaikan otomatis dengan panjang kalimat.' : undefined}
        />
        <div className="grid grid-cols-2 gap-3">
          <ColorInput label="Warna teks" value={subs.color} onChange={(v) => set({ color: v })} swatches={['#FFFFFF', '#FFD60A', '#00E5E3']} />
          {(subs.style === 'karaoke' || subs.style === 'sorot' || (subs.style === 'caption' && !clip.channel)) && <ColorInput label="Warna sorotan" value={subs.hlColor} onChange={(v) => set({ hlColor: v })} swatches={['#9CACBC', '#FFD60A', '#00E5E3', '#FF3B6B']} />}
        </div>
        <Slider
          label="Kata per baris" value={subs.maxWords} min={1} max={8}
          onChange={changeMax}
          hint={subs.edited ? 'Mengubah ini setelah menyunting manual tidak memecah ulang baris.' : undefined}
        />
      </Section>

      <Section
        title={`Teks subtitle (${visible.length})`} desc="Periksa dan perbaiki kata yang salah dengar. Klik baris untuk lompat ke detiknya."
        aside={
          <div className="flex gap-1">
            <button className="icon-btn" aria-label="Tambah baris" onClick={addLine}><Plus size={16} /></button>
            {tr && <button className="icon-btn" aria-label="Buat ulang dari transkrip" onClick={regen}><RefreshCw size={15} /></button>}
          </div>
        }
      >
        {visible.length > 0 && (
          <div className="rounded-2xl bg-raised p-2">
            <p className="mb-1.5 text-xs font-bold">Koreksi kata salah ketik (semua baris)</p>
            <div className="flex gap-1.5">
              <input className="field !py-1 text-sm" placeholder="Salah" value={fixFrom} onChange={(e) => setFixFrom(e.target.value)} aria-label="Kata yang salah" />
              <input className="field !py-1 text-sm" placeholder="Benar" value={fixTo} onChange={(e) => setFixTo(e.target.value)} aria-label="Kata yang benar" onKeyDown={(e) => { if (e.key === 'Enter') fixAll(); }} />
              <button className="btn btn-soft btn-sm shrink-0" onClick={fixAll} disabled={!fixFrom.trim() || !fixTo.trim()}>Ganti</button>
            </div>
            <p className="mt-1 text-[11px] text-mute">Cocok untuk nama orang atau istilah yang salah dengar. Klik kata di baris mana pun untuk membetulkan satu kata saja. Waktu tiap kata tetap.</p>
          </div>
        )}
        {visible.length === 0 && <p className="text-sm text-mute">Belum ada baris. {tr ? 'Klik tombol segarkan untuk membuatnya dari transkrip.' : 'Klik + untuk menambah.'}</p>}
        <ul className="space-y-2">
          {visible.map((l) => (
            <li key={l.id} className="rounded-2xl border border-line p-2">
              <div className="mb-1 flex items-center justify-between">
                <button className="text-xs font-bold tabular-nums text-primary hover:underline" onClick={() => seek(l.s)}>{fmtTime(l.s, true)}</button>
                <span className="flex items-center gap-1">
                  {(subs.style === 'dinamis' || subs.style === 'caption' || subs.style === 'sorot') && (
                    <select
                      className="rounded-lg border border-line bg-bg px-1 py-0.5 text-[11px] font-bold text-mute" aria-label="Posisi baris ini"
                      value={l.place ?? 'auto'}
                      onChange={(e) => set({ lines: subs.lines.map((x) => (x.id === l.id ? { ...x, place: e.target.value as Placement } : x)) })}
                    >
                      {PLACES.map((p) => <option key={p.v} value={p.v}>{p.v === 'auto' ? 'Ikut umum' : p.label}</option>)}
                    </select>
                  )}
                  <button className="icon-btn !h-6 !w-6" aria-label="Hapus baris" onClick={() => delLine(l)}><Trash2 size={13} /></button>
                </span>
              </div>
              {l.words?.length ? (
                <WordChips line={l} onFix={(i, w) => set({ lines: subs.lines.map((x) => (x.id === l.id ? fixWord(x, i, w) : x)), edited: true })} />
              ) : null}
              <textarea
                className="field !rounded-xl !py-1.5" rows={2} value={l.text}
                onChange={(e) => editLine(l, e.target.value)}
                aria-label={`Subtitle pada ${fmtTime(l.s)}`}
              />
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

function fixWord(l: SubLine, i: number, w: string): SubLine {
  const toks = w.split(/\s+/).filter(Boolean);
  if (!l.words || !l.words[i]) return l;
  if (!toks.length) {
    // kata dihapus: sisa kata tetap di waktunya
    const words = l.words.filter((_, k) => k !== i);
    return { ...l, words, text: words.map((x) => x.w).join(' ') };
  }
  const old = l.words[i];
  const d = (old.e - old.s) / toks.length;
  const words = [...l.words.slice(0, i), ...toks.map((t, k) => ({ w: t, s: old.s + d * k, e: old.s + d * (k + 1) })), ...l.words.slice(i + 1)];
  return { ...l, words, text: words.map((x) => x.w).join(' ') };
}

/** Kata-kata satu baris; klik untuk membetulkan satu kata tanpa mengubah waktunya. */
function WordChips({ line, onFix }: { line: SubLine; onFix: (i: number, w: string) => void }) {
  const [edit, setEdit] = useState<{ i: number; v: string } | null>(null);
  return (
    <div className="mb-1 flex flex-wrap gap-1" aria-label="Kata per kata">
      {line.words!.map((w, i) =>
        edit?.i === i ? (
          <input
            key={i} autoFocus className="w-24 rounded-md border border-primary bg-bg px-1 text-xs" value={edit.v} aria-label="Betulkan kata"
            onChange={(e) => setEdit({ i, v: e.target.value })}
            onBlur={() => { if (edit.v !== w.w) onFix(i, edit.v); setEdit(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEdit(null); }}
          />
        ) : (
          <button key={i} type="button" className="rounded-md bg-raised px-1 text-xs hover:bg-brand-soft hover:text-brand-ink" title={`${w.s.toFixed(2)} dtk`} onClick={() => setEdit({ i, v: w.w })}>{w.w}</button>
        ),
      )}
    </div>
  );
}

const CORNERS: { v: Corner; label: string }[] = [
  { v: 'ki', label: 'Kiri atas' }, { v: 'ka', label: 'Kanan atas' }, { v: 'bi', label: 'Kiri bawah' }, { v: 'ba', label: 'Kanan bawah' },
];

export function TextPanel({ clip }: { clip: Clip }) {
  const { updateClip } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (p: Partial<Clip>) => updateClip(clip.id, p);
  const dur = clip.end - clip.start;

  const setOv = (id: string, p: Partial<TextOverlay>) => set({ overlays: clip.overlays.map((o) => (o.id === id ? { ...o, ...p } : o)) });
  const addOv = (text: string, s = 0, e = Math.min(3, dur), y = 0.18) =>
    set({ overlays: [...clip.overlays, { id: uid(), text, s, e, x: 0.5, y, size: 7, color: '#FFFFFF', bg: null }] });

  const upload = (f: File | undefined) => {
    if (!f) return;
    const img = new Image();
    const url = URL.createObjectURL(f);
    img.onload = () => {
      const c = document.createElement('canvas');
      const k = Math.min(1, 600 / img.width);
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      set({ watermark: { ...clip.watermark, enabled: true, source: 'custom', customDataUrl: c.toDataURL('image/png') } });
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Gambar ini tidak bisa dibuka. Coba PNG atau JPG.', 'error'); };
    img.src = url;
  };

  const wm = clip.watermark;
  const setWm = (p: Partial<typeof wm>) => set({ watermark: { ...wm, ...p } });

  const chooseChannel = (id: ChannelId | null) => set(channelPatch(clip, id));
  const tag: NameTag = clip.nameTag ?? { enabled: false, text: '', s: 0, d: 5 };
  const setTag = (p: Partial<NameTag>) => set({ nameTag: { ...tag, ...p } });

  return (
    <div>
      <Section desc="Logo, warna, dan endtag resmi channel sesuai guideline." title="Branding channel">
        <Field label="Channel">
          <select className="field" value={clip.channel ?? ''} onChange={(e) => chooseChannel((e.target.value || null) as ChannelId | null)}>
            <option value="">Tanpa channel</option>
            {CHANNEL_LIST.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        {clip.channel && (
          <div className="space-y-2">
            <Toggle checked={wm.enabled && wm.source === 'channel'} onChange={(v) => setWm(v ? { enabled: true, source: 'channel' } : { enabled: false })} label="Logo channel di sudut" />
            <Toggle checked={clip.credit} onChange={(v) => set({ credit: v })} label="Kredit aset tegak di kiri" />
            <Toggle checked={clip.endtag} onChange={(v) => set({ endtag: v })} label="Endtag di akhir video" hint="Endtag resmi channel masuk dengan transisi green screen di detik terakhir klip. Putar pratinjau sampai akhir untuk melihatnya. Tidak ikut di mode Potong cepat." />
          </div>
        )}
        <p className="text-xs text-mute">Memilih channel juga mengatur subtitle (putih, per kata), fokus narasumber, dan zoom halus sesuai guideline.</p>
      </Section>

      <Section desc="Judul besar yang muncul di awal untuk memancing penonton menonton sampai habis." title={`Judul hook di ${hookDurOf(clip)} detik awal`}>
        <Toggle
          checked={!!clip.hookTitle} onChange={(v) => set({ hookTitle: v })} disabled={!clip.hook.trim()}
          label="Tampilkan judul hook" hint={clip.hookStyle === 'referensi' ? 'Gaya referensi: teks putih rata tengah di bawah wajah, frasa kunci di atas kotak biru keabuan.' : clip.channel ? 'Huruf Funnel Display di area aman atas, sesuai guideline headline channel.' : 'Teks tebal dengan latar gelap di bagian atas.'}
        />
        <Field label="Gaya judul">
          <Seg<HookStyle> value={clip.hookStyle ?? 'kotak'} onChange={(v) => set(v === 'referensi' ? { hookStyle: v, hookDur: clip.hookDur ?? 5, hookHideSubs: clip.hookHideSubs ?? true } : { hookStyle: v })} options={[
            { v: 'kotak', label: 'Kotak gelap (atas)' }, { v: 'referensi', label: 'Referensi Tekno' },
          ]} />
        </Field>
        <Field label="Isi judul hook" hint={clip.hookStyle === 'referensi' ? 'Tandai frasa yang disorot dengan bintang, misalnya: lindungi *data warga* yang bocor. Tanpa bintang, kata terpanjang yang disorot.' : undefined}>
          <input className="field" value={clip.hook} maxLength={90} placeholder="Tulis judul hook" onChange={(e) => set({ hook: e.target.value, hookTitle: clip.hookTitle || (!clip.hook.trim() && !!e.target.value.trim()) })} />
        </Field>
        <Slider label="Lama tampil" value={hookDurOf(clip)} min={2} max={8} step={0.5} onChange={(v) => set({ hookDur: v })} format={(v) => `${v} dtk`} />
        <Toggle checked={!!clip.hookHideSubs} onChange={(v) => set({ hookHideSubs: v })} label="Sembunyikan subtitle selama judul tampil" hint="Seperti video referensi: judul tampil sendiri, subtitle mulai setelah judul hilang." />
        {!clip.hookHideSubs && <p className="text-xs text-mute">Subtitle selama judul tampil otomatis menghindari judul ini.</p>}
      </Section>

      <Section desc="Kotak nama dan jabatan narasumber di atas subtitle, seperti di video referensi." title="Label nama narasumber">
        <Toggle checked={!!tag.enabled} onChange={(v) => setTag({ enabled: v })} label="Tampilkan label nama" />
        <Field label="Nama dan jabatan" hint="Satu baris per Enter, misalnya nama, jabatan, lalu instansi.">
          <textarea className="field min-h-[72px] resize-y" value={tag.text} placeholder={'Pratama Persadha,\nChairman Lembaga Riset\nKeamanan Siber CISSReC'} onChange={(e) => setTag({ text: e.target.value, enabled: tag.enabled || (!tag.text.trim() && !!e.target.value.trim()) })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Slider label="Mulai" value={tag.s} min={0} max={Math.max(1, Math.floor(outDuration(clip)))} step={0.5} onChange={(v) => setTag({ s: v })} format={(v) => `${v} dtk`} />
          <Slider label="Lama tampil" value={tag.d} min={1} max={15} step={0.5} onChange={(v) => setTag({ d: v })} format={(v) => `${v} dtk`} />
        </div>
        <button className="btn btn-soft btn-sm" onClick={() => setTag({ s: Math.max(0, Math.round((srcToOut(clip, usePlayhead.getState().t) ?? 0) * 2) / 2) })}>Mulai di posisi playhead</button>
      </Section>

      <Section
        title="Teks di layar" desc="Teks bebas yang muncul di detik tertentu, misalnya nama narasumber atau poin penting."
        aside={<button className="btn btn-soft btn-sm" onClick={() => addOv('Tulis teks di sini')}><Plus size={14} /> Tambah</button>}
      >
        {clip.hook && !clip.overlays.some((o) => o.text === clip.hook) && (
          <button className="btn btn-soft btn-sm w-full" onClick={() => addOv(clip.hook, 0, Math.min(3, dur), 0.16)}>
            <Type size={14} /> Pakai teks pembuka dari AI
          </button>
        )}
        {clip.overlays.length === 0 && <p className="text-sm text-mute">Belum ada teks. Cocok untuk judul singkat di awal klip.</p>}
        <ul className="space-y-3">
          {clip.overlays.map((o) => (
            <li key={o.id} className="space-y-3 rounded-2xl border border-line p-3">
              <div className="flex items-start gap-2">
                <textarea className="field !rounded-xl" rows={2} value={o.text} aria-label="Isi teks" onChange={(e) => setOv(o.id, { text: e.target.value })} />
                <button className="icon-btn shrink-0" aria-label="Hapus teks" onClick={() => set({ overlays: clip.overlays.filter((x) => x.id !== o.id) })}><Trash2 size={16} /></button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Slider label="Muncul" value={o.s} min={0} max={dur} step={0.1} onChange={(v) => setOv(o.id, { s: Math.min(v, o.e - 0.2) })} format={(v) => `${v.toFixed(1)} dtk`} />
                <Slider label="Hilang" value={o.e} min={0} max={dur} step={0.1} onChange={(v) => setOv(o.id, { e: Math.max(v, o.s + 0.2) })} format={(v) => `${v.toFixed(1)} dtk`} />
                <Slider label="Mendatar" value={o.x} min={0.1} max={0.9} step={0.01} onChange={(v) => setOv(o.id, { x: v })} format={(v) => `${Math.round(v * 100)}%`} />
                <Slider label="Tegak" value={o.y} min={0.05} max={0.95} step={0.01} onChange={(v) => setOv(o.id, { y: v })} format={(v) => `${Math.round(v * 100)}%`} />
              </div>
              <Slider label="Ukuran" value={o.size} min={3} max={14} step={0.1} onChange={(v) => setOv(o.id, { size: v })} format={(v) => v.toFixed(1)} />
              <div className="grid grid-cols-2 gap-3">
                <ColorInput label="Warna teks" value={o.color} onChange={(v) => setOv(o.id, { color: v })} swatches={['#FFFFFF', '#000000']} />
                <div>
                  <Toggle checked={!!o.bg} onChange={(v) => setOv(o.id, { bg: v ? '#ED1847' : null })} label="Latar kotak" />
                  {o.bg && <div className="mt-2"><ColorInput label="Warna latar" value={o.bg} onChange={(v) => setOv(o.id, { bg: v })} swatches={['#ED1847', '#00B2B1', '#000000']} /></div>}
                </div>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-mute">Waktu dihitung dari awal klip.</p>
      </Section>

      <Section desc="Tanda kepemilikan di pojok video supaya klip tidak dicomot tanpa kredit." title="Logo atau watermark">
        <Toggle checked={wm.enabled} onChange={(v) => setWm({ enabled: v })} label="Tampilkan logo / watermark" />
        {wm.enabled && (
          <div className="space-y-3">
            <Field label="Logo">
              <Seg<typeof wm.source> value={wm.source} onChange={(v) => setWm({ source: v })} options={[
                ...(clip.channel ? [{ v: 'channel' as const, label: 'Channel' }] : []),
                { v: 'kumparan-putih', label: 'kumparan putih' }, { v: 'kumparan', label: 'kumparan' }, { v: 'custom', label: 'Unggahan' }, { v: 'teks', label: 'Teks' },
              ]} />
            </Field>
            {wm.source === 'teks' && (
              <Field label="Teks watermark"><input className="field" value={wm.text ?? ''} maxLength={40} placeholder="@akunmu" onChange={(e) => setWm({ text: e.target.value })} /></Field>
            )}
            {wm.source === 'custom' && (
              <>
                <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
                <button className="btn btn-soft btn-sm w-full" onClick={() => fileRef.current?.click()}><Upload size={14} /> {wm.customDataUrl ? 'Ganti gambar' : 'Pilih gambar logo'}</button>
              </>
            )}
            <Field label="Posisi">
              <div className="grid grid-cols-2 gap-1.5">
                {CORNERS.map((c) => (
                  <button key={c.v} className={`btn btn-sm ${wm.corner === c.v ? 'btn-primary' : 'btn-soft'}`} onClick={() => setWm({ corner: c.v })}>{c.label}</button>
                ))}
              </div>
            </Field>
            <Slider label="Ukuran" value={wm.size} min={6} max={40} onChange={(v) => setWm({ size: v })} format={(v) => `${v}%`} />
            <Slider label="Kepekatan" value={wm.opacity} min={0.2} max={1} step={0.05} onChange={(v) => setWm({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
          </div>
        )}
      </Section>
    </div>
  );
}
