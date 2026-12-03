// Voices for every line, all on this machine. Engines are tried in the
// configured order: Kokoro (best, open weights on CPU), then the system voice
// (Windows speech, macOS say, Linux espeak-ng), then silence so a render can
// still finish and be timed while voices are sorted out.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { silence, writeWav, SAMPLE_RATE } from './audio.mjs';
import { estimateSpeechSeconds } from './episode.mjs';
import { run } from './tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const KOKORO_SCRIPT = join(HERE, '..', '..', 'studio', 'tts', 'kokoro_tts.py');

// Kokoro voice ids start with a/b (US/UK) then f/m. Used to pick a matching
// system voice when Kokoro is not installed.
export function voiceHints(voice) {
  const v = String(voice || '');
  return { female: v[1] === 'f', british: v[0] === 'b', lang: v[0] === 'b' ? 'en-gb' : 'en-us' };
}

function wordsPerMinute(speed) { return Math.round(175 * (speed || 1)); }

// Windows built-in speech through .NET. The text goes in an environment
// variable, never into the command line, so nothing in a script can run.
const SAPI_SCRIPT = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  'try { if ($env:STUDIO_TTS_FEMALE -eq "1") { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female) } else { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Male) } } catch {}',
  '$s.Rate = [int]$env:STUDIO_TTS_RATE',
  '$s.SetOutputToWaveFile($env:STUDIO_TTS_OUT)',
  '$s.Speak($env:STUDIO_TTS_TEXT)',
  '$s.Dispose()'
].join('; ');

export function systemVoiceCommand(tools, { text, voice, speed, out }, os = platform()) {
  const hints = voiceHints(voice);
  if (os === 'win32' && tools.powershell) {
    return {
      command: tools.powershell,
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SAPI_SCRIPT],
      env: {
        STUDIO_TTS_TEXT: text,
        STUDIO_TTS_OUT: out,
        STUDIO_TTS_FEMALE: hints.female ? '1' : '0',
        STUDIO_TTS_RATE: String(Math.max(-10, Math.min(10, Math.round(((speed || 1) - 1) * 10))))
      }
    };
  }
  if (os === 'darwin' && tools.say) {
    return { command: tools.say, args: ['-r', String(wordsPerMinute(speed)), '-o', out, '--file-format=WAVE', '--data-format=LEI16@24000', '--', text] };
  }
  if (tools.espeak) {
    return { command: tools.espeak, args: ['-v', `${hints.lang}${hints.female ? '+f3' : '+m3'}`, '-s', String(wordsPerMinute(speed)), '-w', out, '--', text] };
  }
  return null;
}

// jobs: [{ id, text, voice, speed, raw }] where raw is the WAV path to write.
// Returns Map id -> engine used. Any job not written by an engine gets a
// silent clip of the estimated length and engine 'silent'.
export async function speakLines(jobs, { tools, order = ['kokoro', 'system', 'silent'], log = () => {}, signal } = {}) {
  const done = new Map();
  for (const job of jobs) mkdirSync(dirname(job.raw), { recursive: true });

  for (const engine of order) {
    const left = jobs.filter((j) => !done.has(j.id));
    if (!left.length) break;

    if (engine === 'kokoro') {
      if (!tools.kokoro_model || !tools.kokoro_voices || !tools.kokoro_python) {
        log({ event: 'tts_skip', engine, reason: 'Kokoro model or python not configured' });
        continue;
      }
      const jobsFile = join(dirname(left[0].raw), `kokoro-jobs-${process.pid}.json`);
      writeFileSync(jobsFile, JSON.stringify(left.map((j) => ({ text: j.text, voice: j.voice, speed: j.speed, lang: voiceHints(j.voice).lang, out: j.raw }))));
      try {
        await run(tools.kokoro_python, [KOKORO_SCRIPT, '--model', tools.kokoro_model, '--voices', tools.kokoro_voices, '--jobs', jobsFile], {
          timeoutMs: 60 * 60 * 1000, signal,
          onLine: (line) => { try { const e = JSON.parse(line); if (e.event === 'line_failed') log({ event: 'tts_line_failed', engine, out: e.out, error: e.error }); } catch { /* not ours */ } }
        });
      } catch (error) {
        log({ event: 'tts_engine_failed', engine, error: error.message, detail: error.detail });
      } finally {
        rmSync(jobsFile, { force: true });
      }
      for (const j of left) if (existsSync(j.raw)) done.set(j.id, 'kokoro');
      continue;
    }

    if (engine === 'system') {
      for (const j of left) {
        const cmd = systemVoiceCommand(tools, { text: j.text, voice: j.voice, speed: j.speed, out: j.raw });
        if (!cmd) { log({ event: 'tts_skip', engine, reason: 'no system voice found' }); break; }
        try {
          await run(cmd.command, cmd.args, { env: cmd.env, timeoutMs: 120000, signal });
          if (existsSync(j.raw)) done.set(j.id, 'system');
        } catch (error) {
          log({ event: 'tts_line_failed', engine, id: j.id, error: error.message });
        }
      }
      continue;
    }

    if (engine === 'silent') {
      for (const j of left) {
        writeFileSync(j.raw, writeWav(silence(estimateSpeechSeconds(j.text) / (j.speed || 1)), SAMPLE_RATE));
        done.set(j.id, 'silent');
      }
    }
  }
  for (const j of jobs) if (!done.has(j.id)) throw new Error(`no voice engine could speak line ${j.id}`);
  return done;
}
