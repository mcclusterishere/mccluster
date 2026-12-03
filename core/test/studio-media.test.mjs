// McCluster Studio media helpers: WAV in and out, loudness envelopes and
// mixing, the exact command lines handed to FFmpeg, Blender, RIFE and
// Real-ESRGAN, the system-voice fallback (text never on a command line on
// Windows), and studio.json loading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SAMPLE_RATE, WavError, concat, envelope, mixAt, readWav, silence, writeWav } from '../src/studio/audio.mjs';
import {
  CONFIG_DEFAULTS, assembleArgs, blenderArgs, concatList, encodeShotArgs, encoderArgs, loadConfig, realesrganArgs, resolveTools, rifeArgs
} from '../src/studio/tools.mjs';
import { systemVoiceCommand, voiceHints } from '../src/studio/tts.mjs';

test('writeWav and readWav round-trip mono 16-bit audio', () => {
  const tone = new Float32Array(4800).map((_, i) => 0.5 * Math.sin(i / 10));
  const back = readWav(writeWav(tone, SAMPLE_RATE));
  assert.equal(back.sampleRate, SAMPLE_RATE);
  assert.equal(back.samples.length, 4800);
  assert.ok(Math.abs(back.seconds - 0.1) < 1e-9);
  assert.ok(Math.abs(back.samples[100] - tone[100]) < 1e-3);
  assert.throws(() => readWav(Buffer.from('not audio at all')), WavError);
});

test('readWav mixes stereo 16-bit down to mono', () => {
  const frames = 10;
  const buf = Buffer.alloc(44 + frames * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(24000, 24); buf.writeUInt32LE(24000 * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i += 1) { buf.writeInt16LE(16384, 44 + i * 4); buf.writeInt16LE(0, 46 + i * 4); }
  const wav = readWav(buf);
  assert.equal(wav.sampleRate, 24000);
  assert.equal(wav.samples.length, frames);
  assert.ok(Math.abs(wav.samples[0] - 0.25) < 1e-3);
});

test('envelope is normalised per line and closes the mouth under the floor', () => {
  const rate = 1200;
  const loud = new Float32Array(100).fill(0.8);
  const quiet = new Float32Array(100).fill(0.01);
  const env = envelope(concat([loud, quiet, loud]), rate, 12);
  assert.deepEqual(env, [1, 0, 1]);
  assert.deepEqual(envelope(silence(0.5, rate), rate, 12), new Array(6).fill(0));
});

test('mixAt places lines on the shot clock and clips overlaps', () => {
  const rate = 100;
  const one = new Float32Array(10).fill(0.7);
  const mixed = mixAt(1, [{ start_s: 0.2, samples: one }, { start_s: 0.25, samples: one }], rate);
  assert.equal(mixed.length, 100);
  assert.equal(mixed[19], 0);
  assert.ok(Math.abs(mixed[20] - 0.7) < 1e-6);
  assert.equal(mixed[27], 1);
  assert.equal(mixed[40], 0);
});

test('tool command lines are exact and never go through a shell', () => {
  assert.deepEqual(blenderArgs({ script: 's.py', spec: 'spec.json' }),
    ['-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '-P', 's.py', '--', '--spec', 'spec.json']);
  assert.deepEqual(rifeArgs({ input: 'in', output: 'out', model: 'rife-v4.6', count: 48 }),
    ['-i', 'in', '-o', 'out', '-m', 'rife-v4.6', '-n', '48', '-g', '0', '-j', '1:2:2', '-f', '%08d.png']);
  assert.deepEqual(realesrganArgs({ input: 'in', output: 'out', models: 'models' }),
    ['-i', 'in', '-o', 'out', '-n', 'realesr-animevideov3', '-s', '2', '-g', '0', '-f', 'jpg', '-m', 'models']);
  assert.deepEqual(encoderArgs('libx264').slice(0, 2), ['-c:v', 'libx264']);
  assert.ok(encoderArgs('h264_amf').includes('cqp'));
  assert.deepEqual(encoderArgs('h264_videotoolbox'), ['-c:v', 'h264_videotoolbox', '-b:v', '12M']);
});

test('encodeShotArgs doubles or blends frames only when they were not smoothed', () => {
  const base = { frames: 'f', inputFps: 12, fps: 24, audio: 'shot.wav', output: 'shot.mp4', size: [1920, 1080] };
  const dup = encodeShotArgs({ ...base, smooth: 'duplicate' });
  assert.equal(dup[dup.indexOf('-vf') + 1], 'fps=24,scale=1920:1080:flags=lanczos,format=yuv420p');
  const blend = encodeShotArgs({ ...base, smooth: 'blend' });
  assert.match(blend[blend.indexOf('-vf') + 1], /^minterpolate=fps=24:mi_mode=blend,/);
  const smoothed = encodeShotArgs({ ...base, inputFps: 24, pattern: '%08d.jpg' });
  assert.equal(smoothed[smoothed.indexOf('-vf') + 1], 'scale=1920:1080:flags=lanczos,format=yuv420p');
  assert.ok(smoothed.includes(join('f', '%08d.jpg')));
  assert.ok(dup.includes('-map') && dup.includes('aac'));
  assert.equal(dup.at(-1), 'shot.mp4');
});

test('assembleArgs adds soft captions and ducks music under the voices', () => {
  const plain = assembleArgs({ list: 'l.txt', output: 'ep.mp4', srt: 'ep.srt' });
  assert.ok(plain.includes('mov_text'));
  assert.ok(!plain.includes('-filter_complex'));
  const withMusic = assembleArgs({ list: 'l.txt', output: 'ep.mp4', srt: 'ep.srt', music: 'bed.mp3' });
  const graph = withMusic[withMusic.indexOf('-filter_complex') + 1];
  assert.match(graph, /sidechaincompress/);
  assert.equal(withMusic[withMusic.indexOf('[mix]') - 1], '-map');
  assert.ok(withMusic.indexOf('bed.mp3') < withMusic.indexOf('ep.srt'), 'music is input 1, captions input 2');
  assert.equal(concatList(['C:\\a\\b.mp4', "it's.mp4"]), "file 'C:/a/b.mp4'\nfile 'it'\\''s.mp4'\n");
});

test('the system voice keeps script text off the command line', () => {
  assert.deepEqual(voiceHints('bf_emma'), { female: true, british: true, lang: 'en-gb' });
  const text = 'Hello & goodbye | "quoted" %PATH%';
  const win = systemVoiceCommand({ powershell: 'powershell.exe' }, { text, voice: 'af_heart', speed: 1, out: 'o.wav' }, 'win32');
  assert.equal(win.env.STUDIO_TTS_TEXT, text);
  assert.ok(!win.args.join(' ').includes('Hello'));
  const mac = systemVoiceCommand({ say: 'say' }, { text, voice: 'am_michael', speed: 1, out: 'o.wav' }, 'darwin');
  assert.equal(mac.args.at(-1), text);
  assert.equal(mac.args.at(-2), '--');
  const linux = systemVoiceCommand({ espeak: 'espeak-ng' }, { text, voice: 'am_michael', speed: 1.2, out: 'o.wav' }, 'linux');
  assert.deepEqual(linux.args.slice(0, 4), ['-v', 'en-us+m3', '-s', '210']);
  assert.equal(systemVoiceCommand({}, { text, out: 'o.wav' }, 'linux'), null);
});

test('loadConfig reads studio.json (with a BOM) over the defaults, and resolveTools trusts only real paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-config-'));
  try {
    const file = join(dir, 'studio.json');
    const realTool = join(dir, 'blender');
    writeFileSync(realTool, '');
    writeFileSync(file, '\uFEFF' + JSON.stringify({ role: 'hp', engine: 'cycles', tools: { blender: realTool, rife: join(dir, 'missing'), kokoro_model: join(dir, 'nope.onnx') } }));
    const config = loadConfig({ path: file });
    assert.equal(config.role, 'hp');
    assert.equal(config.engine, 'cycles');
    assert.equal(config.crf, CONFIG_DEFAULTS.crf);
    assert.equal(config.source, file);
    const tools = resolveTools(config, { PATH: '' });
    assert.equal(tools.blender, realTool);
    assert.equal(tools.rife, null, 'a configured path that does not exist is not replaced by PATH');
    assert.equal(tools.kokoro_model, null);
    assert.equal(tools.ffmpeg, null);
    writeFileSync(file, '{ not json');
    assert.throws(() => loadConfig({ path: file }), /not valid JSON/);
    const none = loadConfig({ env: { HOME: dir, MCCLUSTER_STUDIO_CONFIG: join(dir, 'absent.json') } });
    assert.equal(none.source, null);
    assert.equal(none.role, 'any');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
