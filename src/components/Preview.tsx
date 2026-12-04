import { useEffect, useMemo, useRef, useState } from 'react';
import { Move } from 'lucide-react';
import type { Clip } from '../types';
import { ASPECT_RATIO } from '../types';
import { useApp, usePlayhead } from '../store';
import { player, togglePlay } from '../lib/player';
import { FONT_FILES, hookDurOf, hookLayout, hookOn, hookRefLayout, isDynamic, layoutClip, nameTagAt, nameTagLayout, refAccent, sorotBox, wmText } from '../lib/subtitles';
import { mappedParts, outDuration, partsOf, srcToOut } from '../lib/segments';
import { cropPosAt, splitAt, splitCropAll, splitPos, splitSegments, zoomAt, zoomStarts, type SplitSeg } from '../lib/framing';
import { CHANNELS, asset } from '../lib/channels';
import { loadSubFonts } from '../lib/sublayout';
import { allEffects, effectState } from '../lib/effects';

function BlurBg({ video, w, h }: { video: HTMLVideoElement | null; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const t = usePlayhead((s) => s.t);
  useEffect(() => {
    const c = ref.current;
    if (!c || !video || !video.videoWidth) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const sw = video.videoWidth, sh = video.videoHeight;
    const tr = w / h, sr = sw / sh;
    let cw = sw, ch = sh;
    if (sr > tr) cw = sh * tr; else ch = sw / tr;
    ctx.drawImage(video, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, c.width, c.height);
  }, [t, video, w, h]);
  return <canvas ref={ref} width={48} height={Math.max(8, Math.round(48 * (h / w)))} className="absolute inset-0 h-full w-full scale-125 blur-xl" aria-hidden />;
}

/** Layar terbagi: dua potongan wajah (atas = orang kiri, bawah = orang kanan) digambar dari video yang sama. */
function SplitLayer({ video, seg, crop, w, h, filter }: { video: HTMLVideoElement | null; seg: SplitSeg; crop: { cw: number; ch: number }; w: number; h: number; filter: string }) {
  const top = useRef<HTMLCanvasElement>(null);
  const bot = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!video) return;
    let raf = 0;
    const draw = () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (vw) {
        for (const [c, f] of [[top.current, seg.a], [bot.current, seg.b]] as const) {
          const ctx = c?.getContext('2d');
          if (!c || !ctx) continue;
          const p = splitPos(f[0], f[1], crop.cw, crop.ch);
          ctx.drawImage(video, p.x * vw, p.y * vh, crop.cw * vw, crop.ch * vh, 0, 0, c.width, c.height);
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [video, seg, crop.cw, crop.ch]);
  const cw = Math.round(Math.min(540, w));
  const ch = Math.round(cw * (h / 2 / w));
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col" style={{ filter }} aria-hidden>
      <canvas ref={top} width={cw} height={ch} className="h-1/2 w-full" />
      <canvas ref={bot} width={cw} height={ch} className="h-1/2 w-full" />
      <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-black/90" style={{ height: Math.max(1, h * 0.004) }} />
    </div>
  );
}

/** Endtag channel di pratinjau: video endtag digambar ke kanvas dengan green screen dibuang. */
function EndtagLayer({ et, w, h }: { et: HTMLVideoElement | null; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !et) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      if (et.readyState >= 2 && et.dataset.on === '1') {
        ctx.drawImage(et, 0, 0, c.width, c.height);
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const m = Math.max(r, b);
          // hijau terang (#0FFD12) dibuat transparan, tepinya dihaluskan
          const k = (g - m - 40) / 50;
          if (k > 0) d[i + 3] = k >= 1 ? 0 : Math.round(255 * (1 - k));
        }
        ctx.putImageData(img, 0, 0);
      } else ctx.clearRect(0, 0, c.width, c.height);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [et]);
  const cw = Math.round(Math.min(480, w));
  return <canvas ref={ref} width={cw} height={Math.round(cw * (h / w))} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />;
}

export default function Preview({ clip }: { clip: Clip }) {
  const { videoUrl, video, updateClip } = useApp();
  const t = usePlayhead((s) => s.t);
  const wrap = useRef<HTMLDivElement>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const [box, setBox] = useState({ w: 640, h: 560 });
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const [hint, setHint] = useState(true);
  const etRef = useRef<HTMLVideoElement>(null);
  const [etEl, setEtEl] = useState<HTMLVideoElement | null>(null);
  const ch0 = clip.channel ? CHANNELS[clip.channel] : null;
  const etOn = !!(clip.endtag && ch0);
  useEffect(() => { setEtEl(etRef.current); }, [etOn]);

  const ar = clip.aspect === 'asli' ? video.w / video.h : ASPECT_RATIO[clip.aspect][0] / ASPECT_RATIO[clip.aspect][1];

  useEffect(() => {
    const r = wrap.current;
    if (!r) return;
    const ro = new ResizeObserver(() => setBox({ w: r.clientWidth, h: Math.min(window.innerHeight * 0.62, 700) }));
    ro.observe(r);
    setBox({ w: r.clientWidth, h: Math.min(window.innerHeight * 0.62, 700) });
    return () => ro.disconnect();
  }, []);

  const fw = Math.max(120, Math.min(box.w, box.h * ar));
  const fh = fw / ar;

  // daftarkan elemen video
  useEffect(() => {
    player.el = vref.current;
    setEl(vref.current);
    return () => { player.el = null; };
  }, [videoUrl]);

  // pindah ke awal klip saat klip berganti
  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    const go = () => { v.currentTime = clip.start; usePlayhead.getState().set(clip.start); };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
    v.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id, videoUrl]);

  useEffect(() => { if (vref.current) { vref.current.playbackRate = clip.speed; vref.current.volume = Math.min(1, clip.volume); } }, [clip.speed, clip.volume, videoUrl]);

  // loop pemutaran di dalam rentang klip, melompat dari bagian ke bagian
  const partsKey = partsOf(clip).map((p) => `${p.s}-${p.e}`).join(',');
  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    const parts = partsOf(clip);
    let raf = 0;
    let curPart = 0;
    const et = etOn ? etRef.current : null;
    const outDur = outDuration(clip);
    const lead = ch0 ? Math.min(ch0.endtag.lead, outDur * 0.5) : 0;
    const etStart = outDur - lead;
    let holding = false; // klip ditahan di frame terakhir sementara endtag diputar
    const etOff = () => { if (et) { et.pause(); et.dataset.on = '0'; } holding = false; };
    const relOf = (ct: number) => srcToOut(clip, ct, curPart) ?? 0;
    const onEtEnd = () => {
      if (!holding) return;
      etOff();
      curPart = 0;
      v.currentTime = parts[0].s;
      v.play().catch(() => undefined);
    };
    et?.addEventListener('ended', onEtEnd);
    const tick = () => {
      if (holding) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (et && !v.paused) {
        const r = relOf(v.currentTime);
        if (r >= etStart && et.dataset.on !== '1') {
          et.dataset.on = '1';
          et.currentTime = Math.max(0, r - etStart);
          et.play().catch(() => undefined);
        } else if (r < etStart - 0.1 && et.dataset.on === '1') etOff();
      }
      if (!v.paused) {
        const ct = v.currentTime;
        const p = parts[curPart];
        if (!p || ct < p.s - 0.3 || ct > p.e + 0.5) {
          // posisi di luar bagian yang sedang diputar (misalnya habis klik timeline)
          const k = parts.findIndex((q) => ct >= q.s - 0.05 && ct < q.e);
          if (k >= 0) curPart = k; else { curPart = 0; v.currentTime = parts[0].s; }
        } else if (ct >= p.e - 0.02) {
          if (et && curPart === parts.length - 1 && et.dataset.on === '1' && !et.ended) {
            // tahan frame terakhir sampai endtag selesai, seperti di hasil ekspor
            holding = true;
            v.pause();
            raf = requestAnimationFrame(tick);
            return;
          }
          curPart = (curPart + 1) % parts.length;
          v.currentTime = parts[curPart].s;
        }
        usePlayhead.getState().set(v.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onPlay = () => {
      usePlayhead.getState().setPlaying(true);
      const k = parts.findIndex((q) => v.currentTime >= q.s - 0.05 && v.currentTime < q.e - 0.05);
      if (k < 0) { curPart = 0; v.currentTime = parts[0].s; } else curPart = k;
    };
    const onPause = () => { if (!holding) { usePlayhead.getState().setPlaying(false); et?.pause(); } };
    const onSeeked = () => {
      usePlayhead.getState().set(v.currentTime);
      if (!et || holding) return;
      // saat dijeda dan digeser ke detik terakhir, tampilkan frame endtag yang sesuai
      const r = relOf(v.currentTime);
      if (v.paused && r >= etStart) { et.dataset.on = '1'; et.currentTime = Math.max(0, r - etStart); }
      else if (v.paused) etOff();
    };
    const onPlay2 = () => { if (holding) return; if (et && et.dataset.on === '1' && et.paused && relOf(v.currentTime) >= etStart) et.play().catch(() => undefined); };
    v.addEventListener('play', onPlay2);
    v.addEventListener('play', onPlay); v.addEventListener('pause', onPause); v.addEventListener('seeked', onSeeked);
    return () => { cancelAnimationFrame(raf); etOff(); et?.removeEventListener('ended', onEtEnd); v.removeEventListener('play', onPlay2); v.removeEventListener('play', onPlay); v.removeEventListener('pause', onPause); v.removeEventListener('seeked', onSeeked); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partsKey, videoUrl, etOn, clip.speed, clip.channel]);

  // geser bingkai (mode potong tengah)
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const vr = video.w / video.h;
  const cover = clip.fit === 'crop' || clip.fit === 'fokus' || clip.aspect === 'asli';
  const overflowX = Math.max(0, (vr > ar ? fh * vr - fw : 0));
  const overflowY = Math.max(0, (vr < ar ? fw / vr - fh : 0));

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, px: clip.posX, py: clip.posY, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (!d.moved || !cover || clip.fit === 'fokus') return;
    setHint(false);
    const patch: Partial<Clip> = {};
    if (overflowX > 1) patch.posX = Math.min(1, Math.max(0, d.px - dx / overflowX));
    if (overflowY > 1) patch.posY = Math.min(1, Math.max(0, d.py - dy / overflowY));
    updateClip(clip.id, patch);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) togglePlay();
  };

  const css = `brightness(${1 + clip.brightness * 1.6}) contrast(${clip.contrast}) saturate(${clip.saturation})`;
  const font = FONT_FILES[clip.subs.font];
  const dynamic = isDynamic(clip);
  const line = clip.subs.enabled && !dynamic ? clip.subs.lines.find((l) => t >= l.s && t < l.e) : undefined;
  const subFs = (fw * clip.subs.size) / 100;
  const rel = srcToOut(clip, t) ?? Math.max(0, t - clip.start);

  // tata letak subtitle dinamis (dihitung ulang kalau ukuran pratinjau atau isi berubah)
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => { loadSubFonts().then(() => setFontTick((x) => x + 1)); }, []);
  const blocks = useMemo(
    () => (clip.subs.enabled && dynamic ? layoutClip(clip, fw, fh, video.w, video.h) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clip.subs, clip.framing, clip.fit, clip.aspect, clip.speed, clip.start, clip.end, clip.extra, clip.channel, fw, fh, video.w, video.h, fontTick, dynamic],
  );
  const shown = blocks.flatMap((b) => b.words.filter((w) => rel >= w.s && rel < w.e));
  // gaya sorot: kotak di kata yang sedang diucapkan
  const sorotNow = useMemo(() => {
    if (clip.subs.style !== 'sorot') return null;
    const b = blocks.find((x) => rel >= x.s && rel < x.e);
    if (!b || !b.words.length) return null;
    let k = 0;
    b.words.forEach((w, i) => { if (i > 0 && rel >= w.ts) k = i; });
    const w = b.words[k];
    return { w, ...sorotBox(w) };
  }, [blocks, rel, clip.subs.style]);

  // bingkai mengikuti narasumber + zoom halus
  const pos = cropPosAt(clip, t, video.w, video.h);
  const starts = useMemo(() => zoomStarts(clip), [clip]);
  const zoom = zoomAt(clip, rel, starts);
  const ch = clip.channel ? CHANNELS[clip.channel] : null;
  const crossing = mappedParts(clip).length > 1;
  const splits = useMemo(() => splitSegments(clip), [clip]);
  const splitNow = splitAt(splits, t);
  const splitCrop = useMemo(() => splitCropAll(splits, video.w, video.h), [splits, video.w, video.h]);
  const hookNow = hookOn(clip) && rel < hookDurOf(clip);
  const hook = hookNow && clip.hookStyle !== 'referensi' ? hookLayout(clip, fw, fh) : null;
  const hookRef = hookNow && clip.hookStyle === 'referensi' ? hookRefLayout(clip, fw, fh) : null;
  const tag = nameTagAt(clip, rel) ? nameTagLayout(clip, fw, fh) : null;
  const wt = wmText(clip);
  const fxList = useMemo(() => allEffects(clip), [clip]);
  const fxs = effectState(fxList, rel);
  const outDur = outDuration(clip);

  const subPos = useMemo(() => {
    const p = clip.subs.position;
    return p === 'atas' ? { top: '9%' } : p === 'tengah' ? { top: '50%', transform: 'translateY(-50%)' } : { bottom: '12%' };
  }, [clip.subs.position]);

  const wmCh = clip.watermark.source === 'channel' && ch ? ch : null;
  const wmSrc = clip.watermark.source === 'custom' ? clip.watermark.customDataUrl
    : wmCh ? asset(wmCh.logo)
    : clip.watermark.source === 'kumparan' ? '/wm-kumparan.png' : '/wm-kumparan-putih.png';
  const mx = wmCh ? fw * wmCh.logoInset[0] / 100 : fw * 0.04;
  const my = wmCh && fh > fw ? fh * wmCh.logoInset[1] / 100 : mx;
  const wmPos: Record<string, React.CSSProperties> = {
    ka: { top: my, right: mx }, ki: { top: my, left: mx }, ba: { bottom: my, right: mx }, bi: { bottom: my, left: mx },
  };

  return (
    <div ref={wrap} className="flex w-full justify-center">
      <div
        className="relative select-none overflow-hidden rounded-2xl bg-black shadow-lg ring-1 ring-line"
        style={{ width: fw, height: fh, touchAction: cover ? 'none' : 'auto', cursor: cover && clip.fit !== 'fokus' && (overflowX > 1 || overflowY > 1) ? 'grab' : 'pointer' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
      >
        <div
          className="absolute inset-0"
          style={{
            transform: fxs.zoom !== 1 || fxs.dx || fxs.dy ? `translate(${(-fxs.dx * 100).toFixed(3)}%, ${(-fxs.dy * 100).toFixed(3)}%) scale(${fxs.zoom})` : undefined,
            transformOrigin: '50% 42%', filter: fxs.gray ? `grayscale(${fxs.gray})` : undefined,
          }}
        >
        {clip.fit === 'blur' && clip.aspect !== 'asli' && <BlurBg video={el} w={fw} h={fh} />}
        <video
          ref={vref}
          src={videoUrl ?? undefined}
          playsInline
          preload="auto"
          className="absolute inset-0 h-full w-full"
          style={{
            objectFit: cover ? 'cover' : 'contain', objectPosition: `${pos.px * 100}% ${pos.py * 100}%`, filter: css,
            transform: zoom !== 1 ? `scale(${zoom})` : undefined, transformOrigin: '50% 42%',
          }}
        />

        {splitNow && <SplitLayer video={el} seg={splitNow} crop={splitCrop} w={fw} h={fh} filter={css} />}
        </div>
        {fxs.flash > 0 && <div className="pointer-events-none absolute inset-0 bg-white" style={{ opacity: Math.min(1, fxs.flash * 0.9) }} />}

        {hook && (
          <div className="pointer-events-none absolute inset-x-0 flex flex-col items-center" style={{ top: hook.top - hook.padY }}>
            {hook.lines.map((ln, i) => (
              <span
                key={i} className="whitespace-nowrap text-white"
                style={{
                  fontFamily: FONT_FILES[hook.font].css, fontWeight: FONT_FILES[hook.font].weight, fontSize: hook.fs, lineHeight: `${hook.lh}px`,
                  background: 'rgba(0,0,0,.75)', padding: `${i === 0 ? hook.padY : 0}px ${hook.padX}px ${i === hook.lines.length - 1 ? hook.padY : 0}px`,
                }}
              >{ln}</span>
            ))}
          </div>
        )}

        {hookRef && (
          <div className="pointer-events-none absolute inset-0">
            {hookRef.runs.map((r, i) => (
              <div key={`r${i}`} className="absolute" style={{ left: r.x0, top: r.cy - (hookRef.lh * 0.98) / 2, width: r.x1 - r.x0, height: hookRef.lh * 0.98, background: `${refAccent(clip)}cc` }} />
            ))}
            {hookRef.rows.flatMap((row, ri) => row.words.map((w, i) => (
              <span
                key={`${ri}-${i}`} className="absolute whitespace-nowrap text-white"
                style={{ left: w.cx, top: row.cy, transform: 'translate(-50%,-50%)', fontFamily: FONT_FILES.funnel.css, fontWeight: FONT_FILES.funnel.weight, fontSize: hookRef.fs, lineHeight: 1, textShadow: '0 1px 3px rgba(0,0,0,.45)' }}
              >{w.w}</span>
            )))}
          </div>
        )}

        {tag && (
          <div
            className="pointer-events-none absolute flex flex-col items-center text-white"
            style={{ left: tag.cx - tag.bw / 2, top: tag.top, width: tag.bw, height: tag.bh, padding: `${tag.padY}px 0`, background: `${refAccent(clip)}bf`, fontFamily: FONT_FILES.funnel.css, fontWeight: FONT_FILES.funnel.weight, fontSize: tag.fs, lineHeight: `${tag.lh}px` }}
          >
            {tag.lines.map((l, i) => <span key={i} className="whitespace-nowrap">{l}</span>)}
          </div>
        )}

        {sorotNow && (
          <div
            className="pointer-events-none absolute"
            style={{
              left: sorotNow.w.cx - sorotNow.bw / 2, top: sorotNow.w.cy - sorotNow.bh / 2, width: sorotNow.bw, height: sorotNow.bh, borderRadius: sorotNow.r,
              background: `${clip.subs.hlColor}cc`, transition: 'left 140ms ease-out, width 140ms ease-out, top 140ms ease-out',
            }}
          />
        )}

        {shown.map((w, i) => (
          <span
            key={i}
            className="pointer-events-none absolute whitespace-nowrap"
            style={{
              left: w.cx, top: w.cy, transform: 'translate(-50%,-50%)',
              fontSize: w.em, lineHeight: 1, fontFamily: font.css, fontWeight: font.weight, color: clip.subs.color,
              textShadow: '0 1px 2px rgba(0,0,0,.55), 0 0 6px rgba(0,0,0,.35)',
              background: w.hl && clip.subs.style === 'caption' ? `${ch?.accent ?? clip.subs.hlColor}cc` : undefined,
              padding: w.hl && clip.subs.style === 'caption' ? '0.1em 0.14em' : undefined,
            }}
          >{w.w}</span>
        ))}

        {clip.credit && ch && (
          <span
            className="pointer-events-none absolute whitespace-nowrap font-extrabold text-white/75"
            style={{ left: fw * 0.03, top: fh * 0.47, transform: 'translate(-50%,-50%) rotate(-90deg)', fontSize: fw * 0.016, fontFamily: FONT_FILES.geist.css }}
          >{ch.credit}</span>
        )}
        {crossing && (
          <span className="pointer-events-none absolute left-2 top-2 rounded-pill bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
            Klip lompat · bagian {Math.max(1, mappedParts(clip).findIndex((p) => t >= p.s - 0.05 && t < p.e) + 1)}/{mappedParts(clip).length}
          </span>
        )}

        {clip.overlays.map((o) =>
          rel >= o.s && rel < o.e && o.text.trim() ? (
            <div
              key={o.id}
              className="pointer-events-none absolute text-center font-extrabold leading-tight"
              style={{
                left: `${o.x * 100}%`, top: `${o.y * 100}%`, transform: 'translate(-50%,-50%)',
                maxWidth: '88%', fontSize: (fw * o.size) / 100, color: o.color, fontFamily: font.css,
                background: o.bg ?? undefined, padding: o.bg ? '0.15em 0.4em' : undefined, borderRadius: o.bg ? '0.2em' : undefined,
                WebkitTextStroke: o.bg ? undefined : `${Math.max(1, (fw * o.size) / 100 / 12)}px #000`, paintOrder: 'stroke fill',
              }}
            >
              {o.text}
            </div>
          ) : null,
        )}

        {line && !(hookNow && clip.hookHideSubs) && (
          <div className="pointer-events-none absolute inset-x-0 flex justify-center px-[6%] text-center" style={subPos}>
            <span
              className="leading-tight"
              style={{
                fontSize: subFs, fontFamily: font.css, fontWeight: font.weight,
                color: clip.subs.color,
                WebkitTextStroke: clip.subs.style === 'kotak' || clip.subs.style === 'minimal' ? undefined : `${subFs * (clip.subs.style === 'garis' ? 0.2 : 0.12)}px #000`,
                paintOrder: 'stroke fill',
                background: clip.subs.style === 'kotak' ? 'rgba(0,0,0,.82)' : undefined,
                padding: clip.subs.style === 'kotak' ? '0.12em 0.4em' : undefined,
                borderRadius: clip.subs.style === 'kotak' ? '0.18em' : undefined,
                textShadow: clip.subs.style === 'minimal' ? '0 2px 6px rgba(0,0,0,.7)' : undefined,
              }}
            >
              {clip.subs.style === 'karaoke' && line.words?.length
                ? line.words.map((w, i) => (
                    <span key={i} style={{ color: t >= w.s ? clip.subs.hlColor : clip.subs.color }}>{clip.subs.uppercase ? w.w.toLocaleUpperCase('id-ID') : w.w}{' '}</span>
                  ))
                : clip.subs.uppercase ? line.text.toLocaleUpperCase('id-ID') : line.text}
            </span>
          </div>
        )}

        {wt && (
          <span
            className="pointer-events-none absolute whitespace-nowrap text-white"
            style={{
              ...wmPos[clip.watermark.corner], ...(clip.watermark.corner === 'ka' || clip.watermark.corner === 'ki' ? { top: fw * 0.04 } : { bottom: fw * 0.04 }),
              ...(clip.watermark.corner === 'ka' || clip.watermark.corner === 'ba' ? { right: fw * 0.04 } : { left: fw * 0.04 }),
              fontFamily: FONT_FILES.geist.css, fontWeight: 800, fontSize: fw * (clip.watermark.size / 100) * 0.24, lineHeight: 1,
              opacity: clip.watermark.opacity, textShadow: '0 0 2px #000, 0 0 2px #000',
            }}
          >{wt}</span>
        )}
        {clip.watermark.enabled && clip.watermark.source !== 'teks' && wmSrc && (
          <img
            src={wmSrc} alt="" className="pointer-events-none absolute"
            style={{ ...wmPos[clip.watermark.corner], width: `${clip.watermark.size}%`, opacity: clip.watermark.opacity }}
          />
        )}

        {clip.progress && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: Math.max(2, fh * 0.006) }}>
            <div className="h-full" style={{ width: `${Math.min(100, (rel / Math.max(0.1, outDur)) * 100)}%`, background: ch?.accent ?? '#FFFFFF' }} />
          </div>
        )}

        {etOn && ch0 && (
          <>
            <video ref={etRef} src={asset(fw > fh ? ch0.endtag.landscape : ch0.endtag.vertical)} muted playsInline preload="auto" className="hidden" data-on="0" />
            <EndtagLayer et={etEl} w={fw} h={fh} />
          </>
        )}

        {cover && hint && clip.fit !== 'fokus' && (overflowX > 1 || overflowY > 1) && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-pill bg-black/65 px-3 py-1 text-xs font-bold text-white">
            <Move size={13} /> Geser untuk mengatur bingkai
          </div>
        )}
      </div>
    </div>
  );
}
