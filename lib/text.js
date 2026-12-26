'use strict';

const MAX_TEXT = 200; // characters in a message, about 12 seconds; also stated on the Flow cards
const MAX_CHUNK = 120; // memory grows with sentence length, so long ones are split

/** Tidy text so it is spoken the way it reads. */
function clean(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D"]/g, '').replace(/\u2026/g, '...')
    .replace(/(-?\d)\s*°\s*C\b/gi, '$1 degrees').replace(/(-?\d)\s*°\s*F\b/gi, '$1 degrees Fahrenheit').replace(/\s*°/g, ' degrees')
    .replace(/(^|\s)-(?=\d)/g, '$1minus ')
    .replace(/£(\d+)\.(\d\d)\b/g, '$1 pounds $2').replace(/£(\d+)/g, '$1 pounds')
    .replace(/(?<![\d.])1 (pound|degree)s\b/g, '1 $1')
    .replace(/(\d)\s*%/g, '$1 percent').replace(/\s*&\s*/g, ' and ')
    .replace(/\s+[-\u2013\u2014]\s+|\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/[\p{Extended_Pictographic}\u200D\uFE0F<>[\]{}|\\^~*_#`]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Split into sentences, then split any long one at a comma, or failing that a space. */
function sentences(text) {
  const out = [];
  for (let rest of text.split(/(?<=[.!?])\s+/)) {
    while (rest.length > MAX_CHUNK) {
      const head = rest.slice(0, MAX_CHUNK);
      let cut = Math.max(...[', ', '; ', ': '].map(m => head.lastIndexOf(m)));
      cut = cut > MAX_CHUNK / 3 ? cut + 1 : head.lastIndexOf(' ');
      if (cut <= 0) cut = MAX_CHUNK;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (/[\p{L}\p{N}]/u.test(rest)) out.push(rest);
  }
  return out;
}

module.exports = { clean, sentences, MAX_TEXT, MAX_CHUNK };
