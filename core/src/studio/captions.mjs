// Captions come straight from the plan: we already know when every line starts
// and ends because we placed the audio there, so no speech recognition is needed.

function stamp(seconds, sep) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(r).padStart(3, '0')}`;
}

// Break long lines into at most two caption rows of about `width` characters.
export function wrapCaption(text, width = 42) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const rows = [];
  let row = '';
  for (const word of words) {
    if (row && (row + ' ' + word).length > width) { rows.push(row); row = word; }
    else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  if (rows.length <= 2) return rows.join('\n');
  // Too long for two rows: split evenly by words instead.
  const half = Math.ceil(words.length / 2);
  return `${words.slice(0, half).join(' ')}\n${words.slice(half).join(' ')}`;
}

// plans: [{ offset_s, plan }] in episode order. cast: [{ id, name }].
export function episodeCues(plans, cast = [], { speakerNames = false } = {}) {
  const names = new Map(cast.map((c) => [c.id, c.name]));
  const cues = [];
  for (const { offset_s: offset, plan } of plans) {
    for (const line of plan.lines) {
      const label = speakerNames ? `${names.get(line.who) || line.who}: ` : '';
      cues.push({
        start_s: offset + line.start_s,
        end_s: offset + line.end_s,
        text: wrapCaption(label + line.text),
        who: line.who,
        line_id: line.id,
        shot_id: plan.shot_id
      });
    }
  }
  return cues;
}

export function toSrt(cues) {
  return cues.map((cue, i) => `${i + 1}\n${stamp(cue.start_s, ',')} --> ${stamp(cue.end_s, ',')}\n${cue.text}\n`).join('\n');
}

export function toVtt(cues) {
  return `WEBVTT\n\n${cues.map((cue) => `${stamp(cue.start_s, '.')} --> ${stamp(cue.end_s, '.')}\n${cue.text}\n`).join('\n')}`;
}

// Plain script text, handy for reading the episode back or feeding a model.
export function toScript(episode) {
  const names = new Map(episode.cast.map((c) => [c.id, c.name]));
  const out = [`${episode.title}`, ''];
  let scene = null;
  for (const shot of episode.shots) {
    if (shot.scene !== scene) { scene = shot.scene; out.push(`[${scene}]`); }
    if (shot.action) out.push(`  (${shot.action})`);
    for (const line of shot.lines) out.push(`${(names.get(line.who) || line.who).toUpperCase()}: ${line.text}`);
  }
  return out.join('\n') + '\n';
}
