'use strict';

// Quiet hours: a time of day when no message is louder than a set volume.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "HH:MM" on the clock where the Homey is. Apps themselves run on UTC. */
function localTime(timeZone, date = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

/** Whether it is quiet hours at this time. `quiet` is the saved setting: `{on, from, to, volume}`, volume in percent. */
function isQuiet(quiet, time) {
  if (!quiet || quiet.on !== true || !TIME.test(quiet.from) || !TIME.test(quiet.to) || !(quiet.volume >= 5 && quiet.volume <= 100)) return false;
  const { from, to } = quiet;
  return from <= to ? time >= from && time < to : time >= from || time < to; // the second kind runs past midnight
}

/** The loudest a message may be at this time, 0-1. */
function loudest(quiet, time) {
  return isQuiet(quiet, time) ? quiet.volume / 100 : 1;
}

module.exports = { isQuiet, loudest, localTime };
