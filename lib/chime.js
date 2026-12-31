'use strict';

// A chime put in front of a message as it is played. Saved messages stay as they are, so it can be changed or turned off freely.

const fs = require('fs');
const path = require('path');

const GAP = 0.15; // seconds between the chime and the voice
const ABOVE = 1.4; // how much louder than the voice: 3 dB. At 11 dB Simon found it startling.

// What makes metal sound like metal: overtones that are not whole multiples of the note, each fading at its own speed.
// [times the note, strength, how fast it fades]
const BELLS = {
  tube: [[0.5, 0.3, 1], [1, 0.7, 1.2], [1.21, 0.1, 2], [2, 1, 1.6], [2.99, 0.65, 2.2], [4.17, 0.45, 3], [5.56, 0.28, 4.5], [7.14, 0.16, 7], [8.92, 0.1, 10]], // a tubular doorbell or orchestral chime
  brass: [[0.5, 0.35, 3], [1, 1, 3], [2.76, 0.6, 5], [5.4, 0.35, 8], [8.93, 0.15, 14]],
};

// The names people see are in settings/index.html. Length is in seconds.
const CHIMES = {
  soft: { bell: 'tube', length: 2.6, knock: 0.08, notes: [{ at: 0, hz: 587.33 }, { at: 0.45, hz: 440 }] }, // D5, A4
  doorbell: { bell: 'tube', length: 3, knock: 0.12, notes: [{ at: 0, hz: 329.63 }, { at: 0.8, hz: 261.63 }] }, // bing (E4), bong (C4)
  alert: { bell: 'brass', length: 1.5, knock: 0.15, notes: [0, 0.24, 0.48].map(at => ({ at, hz: 523.25 })) }, // C5, three times
  cockerel: { file: path.join(__dirname, '../assets/chimes/cockerel.wav') }, // recordings, 22050 Hz mono like the voice
  dog: { file: path.join(__dirname, '../assets/chimes/dog.wav') },
};

/** Samples between -1 and 1. */
function tone({ bell, length, knock, notes }, rate) {
  const out = new Float32Array(Math.round(length * rate));
  let seed = 1;
  const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; }; // the same every time
  for (const { at, hz } of notes) {
    const start = Math.round(at * rate);
    for (const [times, strength, fade] of BELLS[bell]) {
      // A bell is never perfectly round, so every overtone is two that are very slightly apart, which gives the shimmer.
      for (const [w, share] of [[hz * times, 0.65], [hz * times * 1.0015 + 0.4, 0.35]]) {
        for (let i = start; i < out.length; i++) {
          const t = (i - start) / rate;
          out[i] += share * strength * Math.min(1, t / 0.0015) * Math.exp(-fade * t) * Math.sin(2 * Math.PI * w * t);
        }
      }
    }
    for (let i = start, last = 0; i < Math.min(out.length, start + 0.03 * rate); i++) { // the hammer
      const t = (i - start) / rate;
      last += 0.5 * (noise() - last); // takes the hiss off
      out[i] += knock * 4 * last * Math.min(1, t / 0.0005) * Math.exp(-180 * t);
    }
  }
  const end = Math.round(0.4 * rate); // no click where it stops
  for (let i = 0; i < end; i++) out[out.length - 1 - i] *= (i / end) ** 2;
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return out.map(v => Math.tanh(v / top) / Math.tanh(1)); // eases the strike, so the ring is not lost behind it
}

/** The format and samples of a 16-bit WAV, or null if it is something else. */
function read(wav) {
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return null;
  let format;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString('latin1', at, at + 4), size = wav.readUInt32LE(at + 4), from = at + 8;
    if (id === 'data') return format && format.kind === 1 && format.bits === 16 ? { ...format, from, data: wav.subarray(from, from + size) } : null;
    if (id === 'fmt ') format = { kind: wav.readUInt16LE(from), channels: wav.readUInt16LE(from + 2), rate: wav.readUInt32LE(from + 4), bits: wav.readUInt16LE(from + 14) };
    at = from + size + (size & 1);
  }
  return null;
}

/** One 16-bit sample at a time, or null for a recording made at another rate. */
function samples(chime, rate) {
  if (!chime.file) return Array.from(tone(chime, rate), v => Math.round(v * 32767));
  const r = read(fs.readFileSync(chime.file));
  return r && r.rate === rate && r.channels === 1 ? Array.from({ length: r.data.length / 2 }, (_, i) => r.data.readInt16LE(i * 2)) : null;
}

/** How loud the loudest 0.2 seconds is, which is closer to what people hear than the highest peak. */
function loudness(values, rate) {
  const size = Math.round(rate / 5), step = Math.round(rate / 50);
  let most = 0;
  for (let from = 0; from === 0 || from + size <= values.length; from += step) {
    let sum = 0;
    for (let i = from; i < Math.min(from + size, values.length); i++) sum += values[i] ** 2;
    most = Math.max(most, sum / size);
  }
  return Math.sqrt(most);
}

/** The same 16-bit WAV with a chime from CHIMES in front. A file that isn't one is returned untouched: the message matters more than the chime. */
function withChime(wav, id) {
  const voice = Object.hasOwn(CHIMES, id) && read(wav);
  const notes = voice && samples(CHIMES[id], voice.rate);
  if (!notes) return wav;
  const { channels, rate, from, data } = voice;
  const speech = Array.from({ length: Math.floor(data.length / 2 / channels) }, (_, i) => data.readInt16LE(i * 2 * channels));
  const top = notes.reduce((m, v) => Math.max(m, Math.abs(v)), 1);
  const gain = Math.min(ABOVE * loudness(speech, rate) / loudness(notes, rate), 0.95 * 32767 / top);
  const chime = Buffer.alloc((notes.length + Math.round(GAP * rate)) * 2 * channels);
  notes.forEach((v, i) => { for (let c = 0; c < channels; c++) chime.writeInt16LE(Math.round(v * gain), (i * channels + c) * 2); });
  const head = Buffer.from(wav.subarray(0, from));
  head.writeUInt32LE(chime.length + data.length, from - 4);
  head.writeUInt32LE(head.length + chime.length + data.length - 8, 4);
  return Buffer.concat([head, chime, data]);
}

module.exports = { withChime, loudness, CHIMES };
