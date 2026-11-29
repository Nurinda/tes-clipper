import { Check, RotateCcw, Star } from 'lucide-react';
import type { Clip } from '../../types';
import { toast, useApp } from '../../store';
import { Section } from '../ui';
import { TEMPLATES, applyTemplate, rankTemplates, removeTemplate, type TemplateId } from '../../lib/templates';

/** Tab Template: 5 template siap pakai + "Editan awal". */
export default function TemplatePanel({ clip }: { clip: Clip }) {
  const { updateClip, project } = useApp();
  const ranked = rankTemplates(clip);
  const best = ranked[0]?.score > 0 ? ranked[0].t.id : null;
  const cur = (clip.template ?? null) as TemplateId | null;

  const use = (id: TemplateId) => {
    updateClip(clip.id, applyTemplate(clip, id, project?.transcript ?? null));
    const t = TEMPLATES.find((x) => x.id === id)!;
    toast(`Template "${t.name}" dipakai. Semua bagian masih bisa diubah di tab lain.`, 'ok');
  };
  const reset = () => {
    if (!cur) return;
    updateClip(clip.id, removeTemplate(clip));
    toast('Kembali ke editan awal.', 'ok');
  };

  return (
    <div>
      <Section title="Pilih template" desc="Sekali klik mengatur gaya subtitle, efek, transisi, warna, dan judul hook. Urutan disusun dari isi klip ini, yang paling atas paling cocok.">
        <button
          data-template="awal" onClick={reset}
          className={`w-full rounded-2xl border p-3 text-left transition ${!cur ? 'border-primary ring-2 ring-primary/40' : 'border-line hover:border-mute'}`}
        >
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-raised"><RotateCcw size={16} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-extrabold">Editan awal {!cur && <Check size={14} className="text-primary" />}</div>
              <p className="text-xs text-mute">Hasil edit otomatis yang dibuat saat klip dipotong, tanpa template. Pilih ini kalau tidak ada template yang cocok.</p>
            </div>
          </div>
        </button>

        <div className="space-y-2">
          {ranked.map(({ t }) => {
            const on = cur === t.id;
            return (
              <button
                key={t.id} data-template={t.id} onClick={() => use(t.id)}
                className={`w-full overflow-hidden rounded-2xl border text-left transition ${on ? 'border-primary ring-2 ring-primary/40' : 'border-line hover:border-mute'}`}
              >
                <div className="flex gap-3 p-3">
                  <span className="grid h-14 w-10 shrink-0 place-items-end rounded-lg p-1" style={{ background: t.swatch }}>
                    <span className="h-1 w-full rounded bg-white/80" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 font-extrabold">
                      {t.name} {on && <Check size={14} className="text-primary" />}
                      {best === t.id && <span className="chip !bg-primary !text-primary-ink"><Star size={11} /> Cocok untuk klip ini</span>}
                    </div>
                    <p className="text-xs text-mute">{t.desc}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {t.tags.map((g) => <span key={g} className="chip">{g}</span>)}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </Section>
      <Section title="Cara kerja" desc="">
        <ul className="list-disc space-y-1 pl-4 text-xs text-mute">
          <li>Efek template ditempatkan mengikuti kalimat di klip ini (pertanyaan, angka, tawa, kalimat penting), jadi tiap klip hasilnya berbeda.</li>
          <li>Setelah memilih template, kamu tetap bisa mengubah subtitle, efek, dan warna di tab masing-masing.</li>
          <li>Ganti template kapan saja. "Editan awal" selalu mengembalikan tampilan sebelum template pertama dipakai.</li>
        </ul>
      </Section>
    </div>
  );
}
