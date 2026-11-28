// POST /api/hear?game=itsy-say-watch  (body: a short 16 kHz WAV, header x-words: the words the game listens for)
// -> { text }: what the child said, transcribed by Whisper on Workers AI. The audio is not stored.
import { json, slug, familyFor, familyGame } from '../../lib/server.js';
import { b64 } from '../../lib/crypto.js';

// things Whisper tends to "hear" in noise or silence
const PHANTOM = /^(you|thank you|thanks for watching|thank you for watching|bye|subtitles by.*|\.+|♪+)$/i;

export async function onRequestPost({ request, env }) {
  const game = slug(new URL(request.url).searchParams.get('game'));
  const family = await familyFor(request, env);
  if (!game || !family || !(await familyGame(env, family, game))) return json({ error: 'unknown game' }, 404);
  if (!env.AI) return json({ error: 'Listening is not set up on the server (Workers AI binding "AI").' }, 503);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length < 2000 || buf.length > 400000) return json({ error: 'bad audio' }, 400);
  const words = (request.headers.get('x-words') || '').replace(/[^a-z0-9 ,'-]/gi, '').slice(0, 300);
  try {
    const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: b64(buf), task: 'transcribe', language: 'en', vad_filter: false,
      ...(words ? { initial_prompt: `A young child is learning to talk and asks for a video: ${words}.` } : {})
    });
    let text = String(r?.text || '').trim();
    if (words && text.toLowerCase().includes('a young child is learning')) text = '';
    if (PHANTOM.test(text.replace(/[.!?,]/g, '').trim())) text = '';
    return json({ text: text.slice(0, 120) });
  } catch (e) {
    return json({ error: 'Could not listen right now.' }, 502);
  }
}
