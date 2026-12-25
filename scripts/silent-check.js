'use strict';
// Runs the real playback code on real speakers with the sound at zero, then puts the volume back.
// usage: node scripts/silent-check.js <file.wav> <address> [address...]
const Announcer = require('../lib/announcer');
const { Player } = require('../lib/player');
const [, , file, ...addresses] = process.argv;
const t0 = performance.now(), log = (m, d) => console.log(`${Math.round(performance.now() - t0)} ms`, m, d === undefined ? '' : JSON.stringify(d));
const player = new Player({ log }), open = player.open.bind(player);
player.open = async (...a) => { const t = await open(...a); log(`${t.speaker.name} before`, { volume: t.volume, playing: t.music, state: t.pod.nowPlaying.current?.state }); return t; };
const finish = player.finish.bind(player);
player.finish = async t => { await new Promise(r => setTimeout(r, 500)); log(`${t.speaker.name} after`, { volume: t.pod.volume.level }); await finish(t); };
const announcer = new Announcer({ player, log, speech: { async make() { return { file, saved: true }; } } });
const rooms = addresses.map(a => ({ id: a, name: a, address: a }));
(async () => {
  await announcer.say('Silent check.', rooms, 0); log('started');
  while (announcer.running) await new Promise(r => setTimeout(r, 50));
  log('done'); process.exit(0);
})().catch(e => { log('FAILED', e.stack); process.exit(1); });
