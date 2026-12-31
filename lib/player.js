'use strict';

// Plays one sound on one or more HomePods in step, then puts back the volume and any music that was playing.

const { readInfo } = require('./names');

const FRAMES = 352; // audio frames per packet
const sleep = ms => new Promise(r => setTimeout(r, ms));
const toDb = level => (level <= 0 ? -144 : -30 + 30 * level); // what a HomePod's own 0-100% scale means in decibels

async function until(check, ms, step = 50) {
  const end = performance.now() + ms;
  while (!check()) { if (performance.now() > end) return false; await sleep(step); }
  return true;
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * What to start again afterwards: only something audibly playing right now. Paused, stopped, interrupted or queued music gives null,
 * so the app never starts anything that was not already playing.
 */
function playingNow(item) {
  return item && item.state === 'playing' && item.rate !== 0 ? { app: item.app.bundleId, title: item.title } : null;
}

/** Whether to send play: it was playing before, and nothing else has taken over since. */
function shouldResume(before, item) {
  if (!before) return false;
  return !item || item.state !== 'playing' || item.app.bundleId === before.app;
}

const ALLOW = 'In Apple\'s Home app, open Home Settings, then Speakers & TV. Set Allow Speaker & TV Access to "Anyone on the Same Network" and turn off Require Password.';

/** Turns a failed connection into something the user can act on. A speaker that still describes itself is there, but not letting the app in. */
async function whyNot(speaker, err, read = readInfo) {
  const there = await Promise.resolve(read(speaker.address)).then(() => true, () => false);
  return new Error(there ? `${speaker.name} did not let Homey connect. ${ALLOW}` : `Could not reach ${speaker.name}: ${err.message}`);
}

class Player {
  constructor({ log = () => {} } = {}) { this.log = log; }

  /** Loaded on first use: it is an ES module, and most of the app's memory. */
  static async library() {
    if (!Player.lib) {
      const [devices, airplay, source] = await Promise.all([import('@apple-protocols/devices'), import('@apple-protocols/airplay'), import('@apple-protocols/audio-source')]);
      Player.lib = { HomePod: devices.HomePod, openAudioLink: airplay.openAudioLink, streamWithTiming: airplay.streamWithTiming, WavSource: source.WavSource };
    }
    return Player.lib;
  }

  /** Connect and note the volume and what is playing. `kept` carries those over from the message just before this one. */
  async open(speaker, kept) {
    const { HomePod } = await Player.library();
    const pod = new HomePod({ address: speaker.address }, {});
    try {
      await withTimeout(pod.connect(), 10000, 'it did not answer');
      const start = performance.now();
      // The speaker reports its volume and music just after connecting.
      await until(() => pod.volume.level > 0 && performance.now() - start > 300, 1500);
    } catch (err) {
      pod.disconnect().catch(() => {});
      this.log(`${speaker.name}: no connection`, `${err.name}: ${err.message}`);
      throw await whyNot(speaker, err);
    }
    // A carried-over level means the speaker still needs putting back, even if this message fails.
    return { speaker, pod, level: kept ? kept.level : undefined, volume: kept ? kept.volume : pod.volume.level, music: kept ? kept.music : playingNow(pod.nowPlaying.current) };
  }

  /**
   * @param targets From {@link open}.
   * @param level 0-1, or null for each speaker's own volume.
   * @param onStart Runs when the first sound goes out.
   * @param loudest 0-1, never go above this.
   */
  async play(targets, wavFile, level, onStart = () => {}, loudest = 1) {
    const { openAudioLink, streamWithTiming, WavSource } = await Player.library();
    const wav = await WavSource.fromBuffer(wavFile);
    let links = [];
    const setup = await Promise.allSettled(targets.map(async t => {
      t.level = Math.min(level ?? t.volume, loudest);
      const link = await openAudioLink(t.pod.sessions.airplay, { volumeDb: toDb(t.level) });
      try { await link.stream.setup(); } catch (err) { this.close(link); throw err; }
      return { ...link, name: t.speaker.name };
    }));
    const failed = [];
    setup.forEach((r, i) => { if (r.status === 'fulfilled') links.push(r.value); else failed.push(new Error(`${targets[i].speaker.name} did not accept the message: ${r.reason.message}`)); });
    if (!links.length) throw failed[0];
    const all = links;
    const drop = (link, err) => { links = links.filter(l => l !== link); this.log(`${link.name} dropped out`, err.message); if (!links.length) throw err; };
    try {
      // Preparing them together gives every speaker the same start time, which keeps rooms in step.
      const ready = await Promise.all(links.map(l => l.stream.prepare(l.session.target.address)));
      const { sampleRate, packetSize } = ready[0];
      await wav.start();
      let started = false;
      await streamWithTiming(async first => {
        let frames = await wav.readFrames(FRAMES);
        if (!frames || !frames.length) return 0;
        if (frames.length < packetSize) frames = Buffer.concat([frames, Buffer.alloc(packetSize - frames.length)]);
        await Promise.all(links.map(l => l.stream.sendFrameData(frames, first).catch(err => drop(l, err))));
        if (!started) { started = true; onStart(); }
        return FRAMES;
      }, { sampleRate, logger: { debug() {}, info() {}, warn: (...a) => this.log('stream', a.join(' ')), error: (...a) => this.log('stream', a.join(' ')) }, logPrefix: '' });
      await Promise.allSettled(links.map(l => withTimeout(l.stream.finish(), 5000, 'no reply at the end')));
    } finally {
      for (const l of all) this.close(l);
      await Promise.resolve(wav.stop()).catch(() => {});
    }
    return failed;
  }

  close(link) {
    try { link.stream.close(); } catch { /* already closed */ }
    Promise.resolve(link.session.close()).catch(() => {});
  }

  /** Put the speaker back as it was. */
  async restore({ speaker, pod, volume, music, level }) {
    try {
      if (level !== undefined) {
        await sleep(400); // the last of the message is still in the speaker's buffer
        // Always put it back, and check: speakers round, and report the message's volume late, so what they say now can't show whether someone changed it by hand.
        for (let attempt = 0; attempt < 4; attempt++) {
          await pod.volume.set(volume);
          await sleep(300);
          if (await until(() => Math.abs(pod.volume.level - volume) < 0.02, 1200)) break;
          this.log(`${speaker.name}: volume still ${pod.volume.level}, wanted ${volume}`);
        }
      }
      if (music && level !== undefined) {
        await sleep(400);
        // The speaker goes from playing the message, through "interrupted", to "paused". Only then is it ready to play again.
        await until(() => ['paused', 'stopped'].includes(pod.nowPlaying.current?.state), 2000);
        for (let attempt = 0; attempt < 2 && shouldResume(music, pod.nowPlaying.current); attempt++) {
          await pod.playback.play();
          if (await until(() => pod.nowPlaying.current?.state === 'playing', 3000)) break;
        }
        this.log(`${speaker.name}: music ${pod.nowPlaying.current?.state === 'playing' ? 'playing again' : 'did not start again'}`);
      }
    } catch (err) {
      this.log(`${speaker.name}: could not put it back as it was`, err.message);
    }
  }

  async finish(target) {
    await withTimeout(target.pod.disconnect(), 3000, 'slow to disconnect').catch(() => {});
  }
}

module.exports = { Player, whyNot, playingNow, shouldResume, toDb, sleep, withTimeout };
