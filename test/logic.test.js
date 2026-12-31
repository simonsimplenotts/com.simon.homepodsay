'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { listSpeakers, choices, resolve } = require('../lib/speakers');
const { Names } = require('../lib/names');
const { isBusy, findBusy } = require('../lib/in-use');
const { clean, sentences, MAX_CHUNK, MAX_TEXT } = require('../lib/text');
const { playingNow, shouldResume, toDb, Player, whyNot } = require('../lib/player');
const Announcer = require('../lib/announcer');
const Speech = require('../lib/speech');
const { withChime, loudness, CHIMES } = require('../lib/chime');
const { isQuiet, loudest, localTime } = require('../lib/quiet');

const pod = (name, address, txt) => ({ id: name, name, address, txt: { model: 'audioaccessory5,1', deviceid: address, ...txt } });
const network = [
  pod('Office (2)', '10.0.0.3', { tsid: 'AB', pgmid: '2', flags: '0xb8c04' }), pod('Office', '10.0.0.2', { tsid: 'AB', pgmid: '1', flags: '0xbac04' }),
  pod('Kitchen (2)', '10.0.0.4', {}), pod('Lounge', '10.0.0.5', {}), pod('Lounge TV', '10.0.0.6', { model: 'AppleTV14,1' }), pod('Kitchen', '10.0.0.7', { model: 'HomeAccessory17,1' }),
];

test('a pair is one speaker, played on the lead', () => {
  const s = listSpeakers(network);
  assert.deepEqual(s.map(x => [x.name, x.address, x.pair]), [['Kitchen', '10.0.0.4', false], ['Lounge', '10.0.0.5', false], ['Office', '10.0.0.2', true]]);
  assert.equal(listSpeakers([pod('A', '1', {}), pod('A (2)', '2', {})])[1].name, 'A (2)');
});

test('choices: the first box offers all, extra boxes leave out what is taken', () => {
  const s = listSpeakers(network), names = (...a) => choices(s, ...a).map(c => c.name);
  assert.deepEqual(names(), ['All HomePods', 'Kitchen', 'Lounge', 'Office']);
  assert.deepEqual(names('kit'), ['Kitchen']);
  const [, kitchen, , office] = choices(s);
  assert.deepEqual(names('', { extra: true, taken: [kitchen, undefined, null] }), ['Lounge', 'Office', 'No other HomePod']);
  const none = choices(s, 'no other', { extra: true })[0];
  assert.deepEqual(resolve(s, [kitchen, office, none, undefined, kitchen]), { found: [s[0], s[2]], missing: 0 });
  assert.equal(resolve(s, [choices(s)[0], kitchen]).found.length, 3);
  assert.deepEqual(resolve(s, [{ ids: ['gone'] }]), { found: [], missing: 1 });
  assert.equal(resolve(s, { ids: [s[0].id, s[2].id] }).found.length, 2); // cards saved by the first version
});

test('text is tidied and long sentences are split', () => {
  assert.equal(clean('It is 21.5°C & -3 °C 🎉 at 45%'), 'It is 21.5 degrees and minus 3 degrees at 45 percent');
  assert.equal(clean('Diesel is £1.45'), 'Diesel is 1 pound 45');
  assert.equal(clean('1°C, 21°C, 2.1°C'), '1 degree, 21 degrees, 2.1 degrees');
  assert.deepEqual(sentences('It is 3.5 now. Go!'), ['It is 3.5 now.', 'Go!']);
  assert.deepEqual(sentences(' ... '), []);
  const long = sentences(`${'word '.repeat(100)}end.`);
  assert.ok(long.length > 2 && long.every(x => x.length <= MAX_CHUNK));
  assert.equal(long.join(' '), `${'word '.repeat(100)}end.`);
});

test('music is only started again if it was really playing', () => {
  const item = (state, rate = 1, app = 'music') => ({ state, rate, title: 't', app: { bundleId: app } });
  for (const s of ['paused', 'stopped', 'interrupted', 'seeking', 'unknown']) assert.equal(playingNow(item(s)), null);
  assert.equal(playingNow(null), null);
  assert.equal(playingNow(item('playing', 0)), null);
  const was = playingNow(item('playing'));
  assert.ok(was);
  assert.equal(shouldResume(null, item('paused')), false);
  assert.equal(shouldResume(was, item('paused')), true);
  assert.equal(shouldResume(was, item('playing', 1, 'radio')), false);
});

test('volume scale', () => { assert.equal(toDb(1), 0); assert.equal(toDb(0), -144); assert.ok(Math.abs(toDb(0.5) + 15) < 1e-9); });

function fakePod({ volume = 0.4, item = null } = {}) {
  const calls = [];
  return { calls, volume: { level: volume, async set(v) { calls.push(`volume ${v}`); this.level = v; } }, nowPlaying: { current: item }, playback: { async play() { calls.push('play'); if (item) item.state = 'playing'; } }, async disconnect() { calls.push('bye'); } };
}

test('restore puts volume and playing music back, and leaves queued music alone', async () => {
  const player = new Player();
  const item = { state: 'paused', rate: 0, title: 't', app: { bundleId: 'music' } };
  const a = fakePod({ volume: 0.7, item });
  await player.restore({ speaker: { name: 'A' }, pod: a, volume: 0.4, level: 0.7, music: { app: 'music', title: 't' } });
  assert.deepEqual(a.calls, ['volume 0.4', 'play']);
  const b = fakePod({ volume: 0.7, item: { ...item, state: 'paused' } });
  await player.restore({ speaker: { name: 'B' }, pod: b, volume: 0.4, level: 0.7, music: null });
  assert.deepEqual(b.calls, ['volume 0.4']);
  const c = fakePod({ volume: 0.1 }); // a speaker that reports another level than the one asked for
  await player.restore({ speaker: { name: 'C' }, pod: c, volume: 0.4, level: 0.7, music: null });
  assert.deepEqual(c.calls, ['volume 0.4']);
  const d = fakePod({ volume: 0.1 }); // the first attempt does not stick
  const set = d.volume.set; let n = 0; d.volume.set = async function (v) { if (n++) await set.call(this, v); };
  await player.restore({ speaker: { name: 'D' }, pod: d, volume: 0.4, level: 0.7, music: null });
  assert.equal(d.volume.level, 0.4);
});

function wavOf(samples, { rate = 22050, channels = 1, bits = 16 } = {}) {
  const b = Buffer.alloc(44 + samples * channels * bits / 8, 1);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * bits / 8, 28); b.writeUInt16LE(channels * bits / 8, 32); b.writeUInt16LE(bits, 34);
  b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  return b;
}

function setup({ speechFails = false, unreachable = [], check, prefs } = {}) {
  const log = [], seen = { wavs: [] }, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'say-')), 'x.wav'); fs.writeFileSync(file, prefs ? wavOf(1000) : 'x');
  const player = {
    async open(s, kept) { if (unreachable.includes(s.id)) throw new Error(`no ${s.id}`); log.push(`open ${s.id}${kept ? ' kept' : ''}`); return { speaker: s, volume: 1, music: null, level: kept && kept.level }; },
    async play(t, wav, level, onStart, loudest) { seen.wavs.push(wav.length); seen.loudest = loudest; t.forEach(x => { x.level = 0.5; }); log.push(`play ${t.map(x => x.speaker.id)}`); onStart(); return []; },
    async restore(t) { log.push(`restore ${t.speaker.id}`); }, async finish() {},
  };
  return { log, seen, a: new Announcer({ player, check, prefs, speech: { async make() { if (speechFails) throw new Error('no voice'); return { file, saved: true }; } } }) };
}
const [A, B] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const idle = async a => { while (a.running) await new Promise(r => setTimeout(r, 10)); };

test('the same message for two rooms is played together', async () => {
  const { a, log } = setup();
  await Promise.all([a.say('Hello.', [A]), a.say('Hello.', [B])]); await idle(a);
  assert.deepEqual(log, ['open a', 'open b', 'play a,b', 'restore a', 'restore b']);
});

test('two messages in a row put the speaker back once, at the end', async () => {
  const { a, log } = setup();
  await Promise.all([a.say('One.', [A]), a.say('Two.', [A])]); await idle(a);
  assert.deepEqual(log, ['open a', 'play a', 'open a kept', 'play a', 'restore a']);
});

test('one missing room does not stop the others; none at all is an error', async () => {
  const { a, log } = setup({ unreachable: ['b'] });
  await a.say('Hi.', [A, B]); await idle(a);
  assert.ok(log.includes('play a'));
  await assert.rejects(a.say('Hi.', [B]), /no b/); await idle(a);
  await assert.rejects(a.say('  ', [A]), /nothing to say/);
});

test('failed speech is reported and speakers are still released', async () => {
  const { a, log } = setup({ speechFails: true });
  await assert.rejects(a.say('Hi.', [A]), /no voice/); await idle(a);
  assert.deepEqual(log, ['open a', 'restore a']);
});

test('saved speech has unguessable names and is trimmed', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'say-'));
  const s = new Speech({ program: '/x', folder, secret: 'one' });
  assert.notEqual(s.file(['Hi.']), new Speech({ program: '/x', folder, secret: 'two' }).file(['Hi.']));
  for (let i = 0; i < 3; i++) { const f = path.join(folder, `${i}.wav`); fs.writeFileSync(f, ''); fs.truncateSync(f, 20 * 1048576); fs.utimesSync(f, i + 1, i + 1); }
  s.trim();
  assert.deepEqual(fs.readdirSync(folder).sort(), ['1.wav', '2.wav']);
});

test('names come from the speakers themselves, or from Homey if they do not answer', async () => {
  const says = { '10.0.0.4': 'Hallway', '10.0.0.3': 'Office', '10.0.0.2': 'Office' };
  let asked = 0;
  const names = new Names({ read: async a => { asked++; if (a === '10.0.0.5') throw new Error('off'); return { name: says[a], deviceID: a }; } });
  const s = listSpeakers(await names.refresh(network));
  assert.deepEqual(s.map(x => [x.id, x.name]), [['10.0.0.4', 'Hallway'], ['10.0.0.5', 'Lounge'], ['pair:ab', 'Office']]);
  assert.equal(asked, 4); // not the TV or the display
  await names.refresh(network);
  assert.equal(asked, 4);
  const other = new Names({ read: async () => ({ name: 'Hallway', deviceID: 'someone else' }) });
  assert.equal(listSpeakers(await other.refresh(network))[0].name, 'Kitchen');
});

test('in use: the measured signals, and a speaker that does not answer is played on', async () => {
  const busy = (flags, rule) => isBusy({ statusFlags: flags }, rule);
  const cases = { idle: [0x98404, false, false], idlePair: [0xbac04, false, false], film: [0x1bac04, true, false], airplay: [0x5bac04, true, true], airplayPaused: [0x4bac04, true, true] };
  for (const [name, [flags, skip, airplay]] of Object.entries(cases)) {
    assert.deepEqual([busy(flags, 'skip'), busy(flags, 'skip_airplay')], [skip, airplay], name);
    for (const rule of [undefined, null, 'play', 'constructor']) assert.equal(busy(flags, rule), false);
  }
  const read = async a => { if (a === 'off') throw new Error('no answer'); return { statusFlags: a }; };
  const speakers = [{ address: 'off' }, { address: 0x5bac04 }, { address: 0x1bac04 }];
  assert.deepEqual(await findBusy(speakers, () => 'skip_airplay', read), [speakers[1]]);
  let asked = 0;
  assert.deepEqual(await findBusy(speakers, () => undefined, async () => { asked++; return { statusFlags: 0x5bac04 }; }), []);
  assert.equal(asked, 0); // cards without the option never ask
});

test('a busy room is left alone and the others play; all busy is not an error', async () => {
  const check = busy => async (speakers, ruleOf) => speakers.filter(s => ruleOf(s) && busy(s));
  const one = setup({ check: check(s => s.id === 'b') });
  await one.a.say('Hi.', [A, B], null, 'skip'); await idle(one.a);
  assert.deepEqual(one.log, ['open a', 'play a', 'restore a']);
  await one.a.say('Hi.', [B], null, 'skip'); await idle(one.a);
  assert.equal(one.log.length, 3);
  await one.a.say('Hi.', [B]); await idle(one.a);
  assert.deepEqual(one.log.slice(3), ['open b', 'play b', 'restore b']);
  let asked = 0; // becomes busy while the speech is made
  const late = setup({ check: check(s => s.id === 'b' && ++asked === 2) });
  await late.a.say('Hi.', [A, B], null, 'skip'); await idle(late.a);
  assert.deepEqual(late.log, ['open a', 'open b', 'play a', 'restore a']);
  // Our own first message makes the speaker look busy; the second must still play.
  const row = setup({ check: check(() => row.log.includes('play a')) });
  await Promise.all([row.a.say('One.', [A], null, 'skip'), row.a.say('Two.', [A], null, 'skip')]); await idle(row.a);
  assert.deepEqual(row.log, ['open a', 'play a', 'open a kept', 'play a', 'restore a']);
});

test('separate cards with the same message still play together when only some skip busy rooms', async () => {
  const C = { id: 'c', name: 'C' }, busyRooms = ['a', 'b'];
  const { a, log } = setup({ check: async (speakers, ruleOf) => speakers.filter(s => ruleOf(s) && busyRooms.includes(s.id)) });
  await Promise.all([a.say('Done.', [A]), a.say('Done.', [B], null, 'skip_airplay'), a.say('Done.', [C], null, 'skip_airplay')]); await idle(a);
  assert.deepEqual(log, ['open a', 'open c', 'play a,c', 'restore a', 'restore c']); // a is busy too, but its card says play anyway
});

test('a speaker that is there but refuses says which setting to change', async () => {
  const lounge = { name: 'Lounge', address: 'x' }, err = new Error('Cannot start pairing session. 403');
  assert.match((await whyNot(lounge, err, async () => ({}))).message, /^Lounge did not let Homey connect.*Anyone on the Same Network/);
  assert.equal((await whyNot(lounge, new Error('it did not answer'), async () => { throw new Error('off'); })).message, 'Could not reach Lounge: it did not answer');
});

test('the memory check fits the message, and a saved message skips it', async () => {
  const need = n => Speech.needs(['x'.repeat(n)]);
  for (const [length, measured] of [[16, 100], [66, 183], [128, 284]]) assert.ok(need(length) >= measured + 90, `${length} characters`);
  assert.ok(need(10) < 200 && need(MAX_CHUNK) < 400);
  assert.equal(Speech.needs(['Hi.', 'x'.repeat(66)]), need(66)); // the longest sentence decides

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'say-'));
  let free = 250;
  const s = new Speech({ program: '/x', folder, secret: 'one', freemem: () => free * 1048576 });
  s.run = async out => { fs.writeFileSync(out, 'wav'); return {}; };
  await s.make(['Hello there']); // refused before 0.2.1
  await assert.rejects(s.make(['x'.repeat(100)]), /needs 350 MB free and has 250 MB/);
  free = 10;
  assert.equal((await s.make(['Hello there'])).saved, true);
  await assert.rejects(s.make(['Hello again']), /has 10 MB/);
  fs.rmSync(folder, { recursive: true });
});

test('a message can be 200 characters, and the cards say so', async () => {
  const said = [];
  const a = new Announcer({ speech: { make: async parts => { said.push(parts); throw new Error('stop here'); } }, player: { open: async () => { throw new Error('stop here'); } }, check: async () => [] });
  const text = n => 'word '.repeat(n).slice(0, n - 1) + 'x';
  await assert.rejects(a.say(text(201), [{ id: 'a', name: 'A' }]), /has 201 characters and the limit is 200/);
  await assert.rejects(a.say(text(200), [{ id: 'a', name: 'A' }]), err => !/too long/.test(err.message));
  assert.equal(MAX_TEXT, 200);
  for (const f of ['say', 'say_at_volume', 'say_important']) assert.match(require(`../.homeycompose/flow/actions/${f}.json`).args[0].title.en, new RegExp(`up to ${MAX_TEXT} characters`));
});

test('the chime goes in front of the voice and leaves it unchanged', () => {
  for (const id of Object.keys(CHIMES)) for (const channels of [1, 2]) {
    const wav = wavOf(9000, { channels }), voiceLevel = 3000;
    for (let i = 0; i < 9000 * channels; i++) wav.writeInt16LE(i % (2 * channels) < channels ? 3000 : -3000, 44 + i * 2);
    const out = withChime(wav, id), extra = out.length - wav.length;
    if (CHIMES[id].length) assert.equal(extra, (Math.round(CHIMES[id].length * 22050) + Math.round(0.15 * 22050)) * 2 * channels);
    else assert.ok(extra > 0.9 * 22050 * 2 * channels, 'the recording is there');
    assert.equal(out.readUInt32LE(4), out.length - 8);
    assert.equal(out.readUInt32LE(40), out.length - 44);
    assert.ok(out.subarray(44 + extra).equals(wav.subarray(44)));
    const chime = []; for (let i = 44; i < 44 + extra; i += 2 * channels) chime.push(out.readInt16LE(i));
    const level = loudness(chime, 22050) / voiceLevel; // a little louder than the voice, never startling
    assert.ok(level > 1.35 && level < 1.45, `${id} ${level}`);
    assert.ok(chime[0] === 0 && chime.at(-1) === 0); // no click
  }
  for (const other of [Buffer.from('x'), wavOf(10, { bits: 8 }), Buffer.from('RIFF1234WAVE')]) assert.equal(withChime(other, 'soft'), other);
  for (const id of [undefined, null, 'none', 'gone', 'constructor', true]) { const wav = wavOf(10); assert.equal(withChime(wav, id), wav); }
  const offered = [...fs.readFileSync(path.join(__dirname, '../settings/index.html'), 'utf8').matchAll(/<option value="(\w+)">/g)].map(m => m[1]);
  assert.deepEqual(offered, ['none', ...Object.keys(CHIMES)]);
  assert.deepEqual(require('../.homeycompose/flow/actions/set_chime.json').args[0].values.map(v => v.id), offered);
});

test('one chime for messages in a row, none when it is off', async () => {
  const on = setup({ prefs: () => ({ chime: 'doorbell', loudest: 0.2 }) });
  await Promise.all([on.a.say('One.', [A]), on.a.say('Two.', [A])]); await idle(on.a);
  assert.ok(on.seen.wavs[0] > on.seen.wavs[1]);
  assert.equal(on.seen.wavs[1], wavOf(1000).length);
  assert.equal(on.seen.loudest, 0.2);
  const off = setup({ prefs: () => ({}) });
  await off.a.say('One.', [A]); await idle(off.a);
  assert.deepEqual([off.seen.wavs, off.seen.loudest], [[wavOf(1000).length], 1]);
});

test('a message keeps the chime set when it was asked for', async () => {
  let chime = 'none';
  const { a, seen } = setup({ prefs: () => ({ chime }) }), plain = wavOf(1000).length;
  const first = a.say('Quietly.', [A]); chime = 'dog'; // changed straight after, before it plays
  await first; await idle(a);
  await a.say('Loudly.', [A]); await idle(a);
  assert.equal(seen.wavs[0], plain);
  assert.ok(seen.wavs[1] > plain);
});

test('an important message ignores quiet hours, and is not joined to an ordinary one', async () => {
  const limits = [], { a } = setup({ prefs: () => ({ loudest: 0.2 }) }), play = a.player.play;
  a.player.play = (...args) => { limits.push(args[4]); return play(...args); };
  await Promise.all([a.say('Leak.', [A], 0.8), a.say('Leak.', [B], 0.8, null, true)]); await idle(a);
  assert.deepEqual(limits, [0.2, 1]);
});

test('quiet hours, also past midnight, on the local clock', () => {
  const night = { on: true, from: '22:00', to: '07:00', volume: 20 }, day = { on: true, from: '13:00', to: '15:00', volume: 30 };
  for (const [time, want] of [['21:59', 1], ['22:00', 0.2], ['00:00', 0.2], ['06:59', 0.2], ['07:00', 1], ['12:00', 1]]) assert.equal(loudest(night, time), want, time);
  for (const [time, want] of [['12:59', 1], ['13:00', 0.3], ['15:00', 1]]) assert.equal(loudest(day, time), want, time);
  assert.deepEqual(['21:59', '23:00'].map(t => isQuiet({ ...night, volume: 100 }, t)), [false, true]);
  for (const bad of [null, undefined, {}, { ...night, on: false }, { ...night, from: '' }, { ...night, to: '25:00' }, { ...night, volume: 0 }, { ...night, volume: undefined }, { ...night, to: '22:00' }]) assert.equal(loudest(bad, '22:00'), 1);
  assert.equal(localTime('Europe/London', new Date('2026-07-01T23:30:00Z')), '00:30');
  assert.equal(localTime('Europe/Amsterdam', new Date('2026-12-31T21:05:00Z')), '22:05');
});

test('quiet hours lower a loud message and leave a quiet one alone', async () => {
  const levels = [], lib = Player.lib;
  Player.lib = { WavSource: { fromBuffer: async () => ({}) }, openAudioLink: async (_, { volumeDb }) => { levels.push(volumeDb); throw new Error('stop here'); } };
  const targets = () => [{ speaker: { name: 'A' }, volume: 0.6, pod: { sessions: {} } }];
  try {
    for (const [level, limit] of [[0.8, 0.2], [null, 0.2], [0.1, 0.2], [0.8, 1]]) await assert.rejects(new Player().play(targets(), null, level, undefined, limit));
  } finally { Player.lib = lib; }
  assert.deepEqual(levels, [0.2, 0.2, 0.1, 0.8].map(toDb));
});
