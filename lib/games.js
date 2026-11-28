// Games a family gets automatically. A family created before a game existed gets it the first
// time any of its devices or its dashboard asks for that game (starter config + starter playbook).
import kart from '../site/games/itsy-sleepy-kart/game.json';
import sayWatch from '../site/games/itsy-say-watch/game.json';
import { STARTER_PLAYBOOK } from './briefs.js';
import { familyKey, enc } from './crypto.js';

export const AUTO_GAMES = {
  'itsy-sleepy-kart': { title: 'Itsy & Sleepy Kart', config: kart },
  'itsy-say-watch': { title: 'Say & Watch', config: sayWatch }
};

export async function provisionGame(env, family, game) {
  const g = AUTO_GAMES[game]; if (!g) return null;
  const fam = await env.DB.prepare('SELECT id FROM families WHERE id = ?').bind(family).first();
  if (!fam) return null;
  let key = null; try { key = await familyKey(env, family); } catch { return null; }
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO games (id, title) VALUES (?, ?)').bind(game, g.title),
    env.DB.prepare('INSERT OR IGNORE INTO family_games (family_id, game_id, active_version, last_review_at) VALUES (?, ?, 1, ?)').bind(family, game, now),
    env.DB.prepare("INSERT OR IGNORE INTO game_versions (family_id, game_id, version, config_json, changelog, created_by, status, applied_at) VALUES (?, ?, 1, ?, 'Starter version', 'seed', 'live', ?)").bind(family, game, JSON.stringify({ ...g.config, version: 1 }), now),
    env.DB.prepare("INSERT OR IGNORE INTO playbooks (family_id, game_id, version, content, rationale, status, evidence, applied_at) VALUES (?, ?, 1, ?, ?, 'live', 0, ?)").bind(family, game, await enc(key, STARTER_PLAYBOOK), await enc(key, 'Starter playbook before any results.'), now)
  ]);
  return env.DB.prepare('SELECT * FROM family_games WHERE family_id = ? AND game_id = ?').bind(family, game).first();
}
