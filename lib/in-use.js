'use strict';

// Whether a HomePod is busy, from the status it gives out when asked. Asking opens no session and interrupts nothing.
// Apple does not document these signals: docs/homepod-signals.md has the measurements behind them.

const { readInfo } = require('./names');

const PLAYING = 0x100000n; // sound is playing now
const AIRPLAY = 0x400000n; // a phone is AirPlaying to this speaker's Apple TV. Stays on while paused, and after it ends until the Apple TV plays something else or goes off.

const RULES = { skip: PLAYING | AIRPLAY, skip_airplay: AIRPLAY }; // the choices on the Flow cards; anything else means play anyway

function isBusy(info, rule) {
  const watch = Object.hasOwn(RULES, rule) ? RULES[rule] : 0n;
  return (BigInt((info && info.statusFlags) || 0) & watch) !== 0n;
}

/** Which of these speakers to leave alone. `ruleOf` gives each one's rule. One that doesn't answer is played on. */
async function findBusy(speakers, ruleOf, read = readInfo) {
  const checks = await Promise.all(speakers.map(async s => {
    const rule = ruleOf(s);
    if (!Object.hasOwn(RULES, rule)) return false;
    try { return isBusy(await read(s.address), rule); } catch { return false; }
  }));
  return speakers.filter((_, i) => checks[i]);
}

module.exports = { isBusy, findBusy };
