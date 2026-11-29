/**
 * Netlify Function: ambil data grafik "Most Replayed" (heatmap) dari halaman YouTube.
 * Dipanggil dari browser: /.netlify/functions/heatmap?url=<link YouTube>
 * Balasan: { id, title, duration, markers: [{ s, e, v }] }  (detik, intensitas 0..1)
 * Hanya halaman publik yang dibaca. Video tidak diunduh.
 */

export function videoId(url) {
  const u = String(url || '').trim();
  if (/^[\w-]{11}$/.test(u)) return u;
  const m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

/** Ambil objek JSON yang diawali `marker` di dalam HTML (ytInitialData / ytInitialPlayerResponse). */
function jsonAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  const start = html.indexOf('{', i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < html.length; k++) {
    const ch = html[k];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { try { return JSON.parse(html.slice(start, k + 1)); } catch { return null; } } }
  }
  return null;
}

function walk(node, fn) {
  const stack = [node];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n !== 'object') continue;
    fn(n);
    for (const v of Object.values(n)) if (v && typeof v === 'object') stack.push(v);
  }
}

export function parseHeatmap(html) {
  const data = jsonAfter(html, 'var ytInitialData') || jsonAfter(html, 'ytInitialData =');
  const player = jsonAfter(html, 'var ytInitialPlayerResponse') || jsonAfter(html, 'ytInitialPlayerResponse =');
  const vd = player?.videoDetails || {};
  let markers = [];
  if (data) {
    // format baru: frameworkUpdates → macroMarkersListEntity (MARKER_TYPE_HEATMAP)
    walk(data, (n) => {
      const ml = n.macroMarkersListEntity?.markersList;
      if (!markers.length && ml && (!ml.markerType || ml.markerType === 'MARKER_TYPE_HEATMAP') && Array.isArray(ml.markers)) {
        markers = ml.markers.map((m) => {
          const s = Number(m.startMillis) / 1000, d = Number(m.durationMillis) / 1000;
          return { s, e: s + d, v: Number(m.intensityScoreNormalized) };
        });
      }
    });
    // format lama: heatMarkerRenderer
    if (!markers.length) {
      walk(data, (n) => {
        const h = n.heatMarkerRenderer;
        if (h) {
          const s = Number(h.timeRangeStartMillis) / 1000, d = Number(h.markerDurationMillis) / 1000;
          markers.push({ s, e: s + d, v: Number(h.heatMarkerIntensityScoreNormalized) });
        }
      });
    }
  }
  markers = markers
    .filter((m) => Number.isFinite(m.s) && Number.isFinite(m.e) && Number.isFinite(m.v))
    .map((m) => ({ s: +m.s.toFixed(2), e: +m.e.toFixed(2), v: +Math.max(0, Math.min(1, m.v)).toFixed(3) }))
    .sort((a, b) => a.s - b.s);
  // buang duplikat (data yang sama bisa muncul dua kali di halaman)
  markers = markers.filter((m, i) => i === 0 || m.s !== markers[i - 1].s);
  return { title: vd.title || null, duration: vd.lengthSeconds ? Number(vd.lengthSeconds) : null, markers };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': status === 200 ? 'public, max-age=3600' : 'no-store' },
});

export default async (req) => {
  const url = new URL(req.url).searchParams.get('url');
  const id = videoId(url);
  if (!id) return json({ error: 'Link YouTube tidak dikenali.' }, 400);
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}&hl=id&gl=ID&has_verified=1`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'accept-language': 'id-ID,id;q=0.9,en;q=0.8',
        // lewati halaman persetujuan cookie YouTube
        cookie: 'CONSENT=YES+cb.20240101-00-p0.id+FX+000; SOCS=CAI',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return json({ error: `YouTube membalas kode ${res.status}.` }, 502);
    const out = parseHeatmap(await res.text());
    return json({ id, ...out });
  } catch (e) {
    return json({ error: 'Gagal membaca halaman YouTube: ' + (e?.message || e) }, 502);
  }
};
