/* Run the writers' room once, by hand, on the machines that already run the PRIM3 news desk.

     node src/prim3/writers-room-cli.mjs                     # last 7 days of agent briefs from the plane
     node src/prim3/writers-room-cli.mjs --briefs week.json  # or briefs from a file (an array of brief rows)
       [--arc arc.json] [--count 3] [--days 7] [--finale] [--out pitches.json]

   It reads, asks the local model once, checks the answer against the bible (writers-room.mjs) and prints the
   pitches. It stores nothing, schedules nothing and publishes nothing: the owner reads the pitches and decides.
   A weekly timer and a table for accepted missions come later, with the owner's approval. */
import { readFileSync, writeFileSync } from 'node:fs';
import { localAiChat } from '../compute/local-ai-client.mjs';
import { songBook, rankWeek, buildRoomPrompt, reviewSuggestions, SUGGESTION_SCHEMA } from './writers-room.mjs';

/* Owner-named songs that are not on the shelf yet. */
const OFF_SHELF = [{ title: 'Jet Pass' }, { title: 'So Long' }, { title: 'Parking Lot' }, { title: 'Mr. Rogers' }];

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

async function loadBriefs(since) {
  const file = arg('briefs');
  if (file) return JSON.parse(readFileSync(file, 'utf8'));
  const { rest } = await import('../supabase.mjs');
  const { body = [] } = await rest(`prim3_agent_news_briefs?created_at=gte.${encodeURIComponent(since)}&select=id,agent_key,country_iso,brief,headline_count,created_at&order=created_at.desc&limit=500`);
  return body;
}

async function main() {
  const days = Math.max(1, Math.min(14, Number(arg('days', 7)) || 7));
  const until = new Date(), since = new Date(until - days * 86_400_000);
  const albums = JSON.parse(readFileSync(new URL('../../../data/albums.json', import.meta.url), 'utf8'));
  const songs = songBook(albums, OFF_SHELF);
  const arc = arg('arc') ? JSON.parse(readFileSync(arg('arc'), 'utf8')) : [];
  const week = rankWeek(await loadBriefs(since.toISOString()), { since: since.toISOString(), until: until.toISOString() });
  if (!week.length) { console.log(JSON.stringify({ event: 'writers_room_empty', since, until })); return; }
  const response = await localAiChat({
    messages: buildRoomPrompt({ week, arc, songs, count: Number(arg('count', 3)) }),
    schema: SUGGESTION_SCHEMA, think: false, temperature: 0.8, numPredict: 1800, priority: -40,
    metadata: { job_type: 'prim3_writers_room' }
  });
  const result = reviewSuggestions(response?.message?.content, { week, arc, songs, finale: process.argv.includes('--finale') });
  const report = { event: 'writers_room_pitches', model: response?.model || null, since, until, regions: week.map((r) => r.agent_key), ...result };
  if (arg('out')) writeFileSync(arg('out'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => { console.error(JSON.stringify({ event: 'writers_room_failed', message: error.message })); process.exitCode = 1; });
