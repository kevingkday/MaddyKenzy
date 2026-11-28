// POST /api/videos {game, videos:[{url|id, words, title?}], pin?} -> saves the family's video list for Say & Watch
// as a new live version. Only a grown-up (signed-in parent or PIN) can change it; the nightly reviewer never does.
import { json, grownup } from '../../lib/server.js';

const ID = /^[A-Za-z0-9_-]{11}$/;
export function videoId(s) {
  s = String(s || '').trim();
  if (ID.test(s)) return s;
  try {
    const u = new URL(s.startsWith('http') ? s : 'https://' + s);
    const h = u.hostname.replace(/^www\.|^m\.|^music\./, '');
    let id = null;
    if (h === 'youtu.be') id = u.pathname.slice(1, 12);
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = u.searchParams.get('v') || (u.pathname.match(/\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/) || [])[1];
    return ID.test(id || '') ? id : null;
  } catch { return null; }
}
const clean = (s, n) => String(s || '').replace(/[<>{}\[\]\\]|https?:\/\/\S*/gi, '').replace(/\s+/g, ' ').trim().slice(0, n);

async function titleOf(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, { signal: AbortSignal.timeout(4000) });
    if (r.ok) return clean((await r.json()).title, 60);
  } catch { /* keep going */ }
  return '';
}

export async function onRequestPost({ request, env }) {
  const g = await grownup(request, env); if (g instanceof Response) return g;
  const { family, game, body } = g;
  if (game !== 'itsy-say-watch') return json({ error: 'This game has no video list.' }, 400);
  const list = Array.isArray(body.videos) ? body.videos.slice(0, 24) : null;
  if (!list) return json({ error: 'No videos sent.' }, 400);
  const videos = [], seen = new Set();
  for (const v of list) {
    const id = videoId(v.id || v.url);
    if (!id) return json({ error: "One of those doesn't look like a YouTube video link." }, 400);
    if (seen.has(id)) continue; seen.add(id);
    const words = String(Array.isArray(v.words) ? v.words.join(',') : v.words || '').toLowerCase().split(',')
      .map(w => w.replace(/[^a-z' -]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 4).map(w => w.slice(0, 24));
    if (!words.length) return json({ error: 'Each video needs at least one word to say.' }, 400);
    videos.push({ id, title: clean(v.title, 60) || await titleOf(id) || words[0], words });
  }
  const fg = await env.DB.prepare('SELECT active_version FROM family_games WHERE family_id = ? AND game_id = ?').bind(family, game).first();
  const cur = await env.DB.prepare('SELECT config_json FROM game_versions WHERE family_id = ? AND game_id = ? AND version = ?').bind(family, game, fg.active_version).first();
  const max = await env.DB.prepare('SELECT max(version) AS v FROM game_versions WHERE family_id = ? AND game_id = ?').bind(family, game).first();
  const version = (max?.v || 0) + 1, now = Date.now();
  const config = { ...JSON.parse(cur.config_json), videos, version };
  const stmts = [
    env.DB.prepare("INSERT INTO game_versions (family_id, game_id, version, config_json, changelog, created_by, status, parent_version, applied_at) VALUES (?,?,?,?,?,'parent','live',?,?)")
      .bind(family, game, version, JSON.stringify(config), `Grown-up updated the video list (${videos.length} video${videos.length === 1 ? '' : 's'})`, fg.active_version, now),
    env.DB.prepare('UPDATE family_games SET active_version = ? WHERE family_id = ? AND game_id = ?').bind(version, family, game)
  ];
  // a suggestion that is still waiting keeps its own changes but takes the new list
  const { results: waiting } = await env.DB.prepare("SELECT version, config_json FROM game_versions WHERE family_id = ? AND game_id = ? AND status = 'proposed'").bind(family, game).all();
  for (const w of waiting) stmts.push(env.DB.prepare('UPDATE game_versions SET config_json = ? WHERE family_id = ? AND game_id = ? AND version = ?')
    .bind(JSON.stringify({ ...JSON.parse(w.config_json), videos }), family, game, w.version));
  await env.DB.batch(stmts);
  return json({ ok: true, version, videos });
}
