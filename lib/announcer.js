'use strict';

// Takes messages one at a time: makes the speech and connects to the speakers side by side, plays it, then puts the speakers back.

const fs = require('fs');
const { sentences, clean, MAX_TEXT } = require('./text');
const { sleep } = require('./player');
const { findBusy } = require('./in-use');
const { withChime } = require('./chime');

class Announcer {
  /** @param prefs Gives `{chime, loudest}`: a name from chime.js or nothing, as it is when the message is asked for, and 0-1, as it is when the message plays. */
  constructor({ speech, player, check = findBusy, prefs = () => ({}), log = () => {} }) { Object.assign(this, { speech, player, check, prefs, log, queue: [], running: false }); }

  /** Resolves when the message starts to play, or when every speaker was left alone. `ifBusy` is one of the rules in in-use.js. An important message ignores quiet hours. */
  say(text, speakers, level = null, ifBusy = null, important = false) {
    const parts = sentences(clean(text));
    if (!parts.length) return Promise.reject(new Error('There is nothing to say.'));
    const length = [...String(text).trim()].length; // as written, with any tags filled in
    if (length > MAX_TEXT) return Promise.reject(new Error(`The message is too long: it has ${length} characters and the limit is ${MAX_TEXT}.`));
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      const { chime } = this.prefs(); // now, so a Flow can change it straight after its message
      const key = JSON.stringify([parts, level, important, chime]);
      const same = this.queue.find(j => j.key === key);
      if (same) { // the same message for another room: play both in step
        for (const s of speakers) {
          if (!same.speakers.some(x => x.id === s.id)) { same.speakers.push(s); same.rules.set(s.id, ifBusy); }
          else if (same.rules.get(s.id) !== ifBusy) same.rules.set(s.id, null); // two cards disagree about one room: play
        }
        same.waiters.push(waiter);
      } else this.queue.push({ key, parts, speakers: [...speakers], rules: new Map(speakers.map(s => [s.id, ifBusy])), level, important, chime, waiters: [waiter] });
      if (!this.running) this.drain();
    });
  }

  async drain() {
    this.running = true;
    let kept = new Map();
    try {
      await sleep(150); // lets the same message for several rooms join up
      while (this.queue.length) kept = await this.run(this.queue.shift(), kept);
    } finally { this.running = false; }
  }

  async run(job, kept) {
    const t0 = performance.now(), at = () => Math.round(performance.now() - t0);
    const started = () => { this.log('playing', { afterMs: at(), rooms: targets.map(t => t.speaker.name) }); job.waiters.forEach(w => w.resolve()); };
    const next = new Map();
    let targets = [], error;
    // A speaker still held from the message before is ours, so it only looks busy.
    const leaveAlone = async speakers => {
      const busy = await this.check(speakers.filter(s => !kept.has(s.id)), s => job.rules.get(s.id));
      if (busy.length) this.log('in use, left alone', busy.map(s => s.name));
      return busy;
    };
    try {
      const inUse = await leaveAlone(job.speakers);
      const speakers = job.speakers.filter(s => !inUse.includes(s));
      if (!speakers.length) { job.waiters.forEach(w => w.resolve()); return next; }
      const making = this.speech.make(job.parts);
      const opening = Promise.allSettled(speakers.map(s => this.player.open(s, kept.get(s.id))));
      const [made, opened] = await Promise.allSettled([making, opening]);
      const failed = [];
      for (const r of opened.value) if (r.status === 'fulfilled') targets.push(r.value); else failed.push(r.reason);
      if (made.status === 'rejected') throw made.reason;
      if (!targets.length) throw failed[0];
      // Making the speech can take a while, so look again just before speaking.
      const nowInUse = await leaveAlone(targets.map(t => t.speaker));
      const dropped = targets.filter(t => nowInUse.includes(t.speaker));
      targets = targets.filter(t => !dropped.includes(t));
      await Promise.all(dropped.map(t => this.player.finish(t))); // nothing was played or changed, so nothing to put back
      if (!targets.length) { job.waiters.forEach(w => w.resolve()); return next; }
      this.log('ready', { afterMs: at(), saved: made.value.saved, ...made.value.info, playingBefore: targets.filter(t => t.music).map(t => t.speaker.name) });
      const { loudest: limit = 1 } = this.prefs(), loudest = job.important ? 1 : limit;
      let wav = fs.readFileSync(made.value.file);
      if (job.chime && !targets.every(t => kept.has(t.speaker.id))) wav = withChime(wav, job.chime); // once for messages in a row
      if (loudest < 1) this.log('quiet hours', { loudest });
      failed.push(...await this.player.play(targets, wav, job.level, started, loudest));
      for (const f of failed) this.log('missed a room', f.message);
    } catch (err) {
      error = err;
      this.log('failed', err.message);
    }
    // When another message follows for the same speaker, leave the music off until the last one.
    const upNext = this.queue[0] ? this.queue[0].speakers.map(s => s.id) : [];
    await Promise.all(targets.map(async t => {
      if (upNext.includes(t.speaker.id)) next.set(t.speaker.id, { name: t.speaker.name, level: t.level, volume: t.volume, music: t.music });
      else await this.player.restore(t);
      await this.player.finish(t);
    }));
    // A speaker carried over from the message before, but not reached this time, still needs putting back.
    for (const [id, k] of kept) if (!targets.some(t => t.speaker.id === id)) this.log('could not put back', k.name);
    if (error) job.waiters.forEach(w => w.reject(error)); else job.waiters.forEach(w => w.resolve());
    return next;
  }
}

module.exports = Announcer;
