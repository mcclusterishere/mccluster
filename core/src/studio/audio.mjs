// Small WAV toolkit for the studio. Everything here is pure JavaScript so the
// shot timing, mouth movement and episode soundtrack can be built and tested
// without any audio library. ffmpeg normalizes every voice line to 48 kHz mono
// 16-bit PCM first (see tools.mjs), which is the only format we write.

export const SAMPLE_RATE = 48000;

export class WavError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WavError';
    this.code = 'STUDIO_WAV_INVALID';
  }
}

// Parse a RIFF/WAVE buffer holding 8/16/24/32-bit PCM or 32-bit float.
// Returns mono Float32 samples in -1..1 (channels are averaged).
export function readWav(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new WavError('not a RIFF/WAVE file');
  }
  let offset = 12;
  let fmt = null;
  let data = null;
  while (offset + 8 <= buf.length) {
    const chunk = buf.toString('ascii', offset, offset + 4);
    let size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    // Streams written by ffmpeg to a pipe can carry 0xFFFFFFFF sizes.
    if (start + size > buf.length) size = buf.length - start;
    if (chunk === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(start),
        channels: buf.readUInt16LE(start + 2),
        sampleRate: buf.readUInt32LE(start + 4),
        bits: buf.readUInt16LE(start + 14)
      };
      if (fmt.format === 0xfffe && size >= 26) fmt.format = buf.readUInt16LE(start + 24);
    } else if (chunk === 'data') {
      data = buf.subarray(start, start + size);
    }
    offset = start + size + (size % 2);
  }
  if (!fmt) throw new WavError('missing fmt chunk');
  if (!data) throw new WavError('missing data chunk');
  const { format, channels, bits } = fmt;
  if (!channels) throw new WavError('zero channels');
  const bytes = bits / 8;
  if (![1, 3].includes(format) || ![8, 16, 24, 32].includes(bits) || (format === 3 && bits !== 32)) {
    throw new WavError(`unsupported WAV format ${format}/${bits}-bit`);
  }
  const frames = Math.floor(data.length / (bytes * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const p = (i * channels + c) * bytes;
      let v;
      if (format === 3) v = data.readFloatLE(p);
      else if (bits === 8) v = (data[p] - 128) / 128;
      else if (bits === 16) v = data.readInt16LE(p) / 32768;
      else if (bits === 24) v = data.readIntLE(p, 3) / 8388608;
      else v = data.readInt32LE(p) / 2147483648;
      sum += v;
    }
    out[i] = sum / channels;
  }
  return { sampleRate: fmt.sampleRate, samples: out, seconds: frames / fmt.sampleRate };
}

// Write mono 16-bit PCM.
export function writeWav(samples, sampleRate = SAMPLE_RATE) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), 44 + i * 2);
  }
  return buf;
}

export function silence(seconds, sampleRate = SAMPLE_RATE) {
  return new Float32Array(Math.max(0, Math.round(seconds * sampleRate)));
}

// Loudness per video frame, scaled so the loudest frame of the line is 1.
// Quiet frames under a noise floor read as 0 so mouths close between words.
export function envelope(samples, sampleRate, fps, { floor = 0.08 } = {}) {
  const hop = sampleRate / fps;
  const frames = Math.max(1, Math.ceil(samples.length / hop));
  const rms = new Array(frames).fill(0);
  for (let f = 0; f < frames; f += 1) {
    const a = Math.floor(f * hop);
    const b = Math.min(samples.length, Math.floor((f + 1) * hop));
    let sum = 0;
    for (let i = a; i < b; i += 1) sum += samples[i] * samples[i];
    rms[f] = b > a ? Math.sqrt(sum / (b - a)) : 0;
  }
  const peak = Math.max(...rms);
  if (!(peak > 1e-6)) return rms.map(() => 0);
  return rms.map((v) => {
    const n = v / peak;
    return n < floor ? 0 : Math.round(Math.min(1, n) * 1000) / 1000;
  });
}

// Place each line's samples at its planned start inside a shot-length buffer.
// lines: [{ start_s, samples }]. Overlaps are mixed and clipped.
export function mixAt(durationS, lines, sampleRate = SAMPLE_RATE) {
  const out = new Float32Array(Math.max(1, Math.round(durationS * sampleRate)));
  for (const line of lines) {
    const at = Math.round(line.start_s * sampleRate);
    const src = line.samples;
    for (let i = 0; i < src.length && at + i < out.length; i += 1) {
      if (at + i >= 0) out[at + i] = Math.max(-1, Math.min(1, out[at + i] + src[i]));
    }
  }
  return out;
}

// Concatenate sample arrays end to end.
export function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
