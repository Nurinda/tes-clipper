import { Crosshair, Sparkles, Trash2, Wand2 } from 'lucide-react';
import type { Clip, ClipEffect, EffectKind, Transition, ZoomLevel } from '../../types';
import { toast, useApp, usePlayhead } from '../../store';
import { Section, Seg, Slider, Toggle } from '../ui';
import { EFFECTS, autoEffects, newEffect } from '../../lib/effects';
import { outDuration, outToSrc, partsOf, srcToOut } from '../../lib/segments';
import { seek } from '../../lib/player';
import { fmtTime } from '../../lib/utils';

const KINDS = Object.keys(EFFECTS) as EffectKind[];

export default function EffectsPanel({ clip }: { clip: Clip }) {
  const { updateClip, project } = useApp();
  const set = (p: Partial<Clip>) => updateClip(clip.id, p);
  const list = clip.effects ?? [];
  const dur = outDuration(clip);
  const setList = (l: ClipEffect[]) => set({ effects: [...l].sort((a, b) => a.t - b.t) });
  const setFx = (id: string, p: Partial<ClipEffect>) => setList(list.map((e) => (e.id === id ? { ...e, ...p } : e)));

  const nowOut = () => srcToOut(clip, usePlayhead.getState().t) ?? 0;
  const add = (k: EffectKind) => {
    const e = newEffect(k, Math.min(nowOut(), Math.max(0, dur - 0.5)));
    setList([...list, { ...e, d: Math.min(e.d, dur - e.t) }]);
    toast(`${EFFECTS[k].label} ditambahkan di ${fmtTime(e.t, true)}.`, 'ok');
  };
  const auto = () => {
    const fx = autoEffects(clip, project?.transcript ?? null);
    if (!fx.length) { toast('Tidak ada momen yang cocok untuk efek otomatis. Coba nyalakan subtitle dulu.', 'info'); return; }
    // ganti efek otomatis sebelumnya, efek yang ditambah manual tetap
    setList([...list.filter((e) => !e.id.startsWith('auto')), ...fx.map((e, i) => ({ ...e, id: `auto${i}-${e.id}` }))]);
    toast(`${fx.length} efek ditambahkan di kalimat seru, pertanyaan, dan momen tawa.`, 'ok');
  };

  return (
    <div>
      <Section desc="AI menaruh efek di momen yang pas tanpa perlu diatur satu per satu." title="Efek otomatis">
        <div className="flex gap-2">
          <button className="btn btn-primary btn-sm flex-1" onClick={auto}><Wand2 size={14} /> Tambahkan efek otomatis</button>
          {list.length > 0 && <button className="btn btn-soft btn-sm" onClick={() => setList([])}><Trash2 size={14} /> Hapus semua</button>}
        </div>
        <p className="text-xs text-mute">Zoom cepat di kalimat seru dan pertanyaan, goyang di momen tawa. Paling sering satu efek tiap 4 detik supaya tidak berlebihan.</p>
      </Section>

      <Section desc="Tambahkan efek sendiri di detik yang sedang diputar." title="Tambah efek di posisi video">
        <div className="grid grid-cols-2 gap-1.5">
          {KINDS.map((k) => (
            <button key={k} className="btn btn-soft btn-sm !justify-start" title={EFFECTS[k].hint} onClick={() => add(k)}>
              <Sparkles size={13} /> {EFFECTS[k].label}
            </button>
          ))}
        </div>
        <p className="text-xs text-mute">Geser video ke detik yang diinginkan, lalu pilih efeknya.</p>
      </Section>

      <Section title={`Daftar efek (${list.length})`}>
        {list.length === 0 && <p className="text-sm text-mute">Belum ada efek.</p>}
        <ul className="space-y-2">
          {list.map((e) => (
            <li key={e.id} className="space-y-2 rounded-2xl border border-line p-2.5">
              <div className="flex items-center gap-2">
                <select
                  className="field !py-1 text-sm" value={e.kind} aria-label="Jenis efek"
                  onChange={(ev) => { const k = ev.target.value as EffectKind; setFx(e.id, { kind: k, d: EFFECTS[k].d, amt: EFFECTS[k].amt }); }}
                >
                  {KINDS.map((k) => <option key={k} value={k}>{EFFECTS[k].label}</option>)}
                </select>
                <button className="icon-btn shrink-0" aria-label="Lihat efek ini" title="Lihat" onClick={() => seek(outToSrc(clip, Math.max(0, e.t - 0.5)))}><Crosshair size={15} /></button>
                <button className="icon-btn shrink-0" aria-label="Hapus efek" onClick={() => setList(list.filter((x) => x.id !== e.id))}><Trash2 size={15} /></button>
              </div>
              <Slider label="Mulai" value={e.t} min={0} max={Math.max(0.1, dur - 0.1)} step={0.05} onChange={(v) => setFx(e.id, { t: v })} format={(v) => fmtTime(v, true)} />
              <div className="grid grid-cols-2 gap-3">
                <Slider label="Lama" value={e.d} min={0.2} max={8} step={0.05} onChange={(v) => setFx(e.id, { d: v })} format={(v) => `${v.toFixed(1)} dtk`} />
                {e.kind !== 'hitamputih' && <Slider label="Kekuatan" value={e.amt} min={0.1} max={1} step={0.05} onChange={(v) => setFx(e.id, { amt: v })} format={(v) => `${Math.round(v * 100)}%`} />}
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section desc="Gerakan kamera pelan supaya gambar tidak terasa diam." title="Zoom halus per shot">
        <Seg<ZoomLevel> value={clip.zoom} onChange={(v) => set({ zoom: v })} options={[
          { v: 'mati', label: 'Mati' }, { v: 'halus', label: 'Halus' }, { v: 'sedang', label: 'Sedang' },
        ]} />
        <p className="text-xs text-mute">Gambar membesar pelan-pelan di tiap shot (halus 6%, sedang 11%), lalu kembali saat kamera atau bagian berganti.</p>
      </Section>

      {partsOf(clip).length > 1 && (
        <Section desc="Efek perpindahan saat klip melompat ke bagian lain (hook atau potongan lompat)." title="Transisi antar bagian">
          <Seg<Transition> label="Transisi" value={clip.transition ?? 'langsung'} onChange={(v) => set({ transition: v })} options={[
            { v: 'langsung', label: 'Langsung' }, { v: 'kilat', label: 'Kilat putih' }, { v: 'zoom', label: 'Zoom' },
          ]} />
          <p className="text-xs text-mute">Dipakai di setiap sambungan klip lompat, hook, atau kompilasi.</p>
        </Section>
      )}

      <Section desc="Garis tipis yang bergerak menunjukkan sisa durasi, membuat penonton bertahan sampai habis." title="Bar progres">
        <Toggle checked={!!clip.progress} onChange={(v) => set({ progress: v })} label="Tampilkan bar progres di bawah video" hint="Garis tipis yang memanjang sampai klip selesai, membantu penonton bertahan sampai akhir." />
      </Section>
    </div>
  );
}
