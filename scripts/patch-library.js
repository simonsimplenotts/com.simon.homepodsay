'use strict';
// The published apple-protocols beta leaves out its AudioMultiplexer, which plays one sound on several speakers in step.
// This exports the two internal parts it is made of, so lib/player.js can do the same. The version is pinned in package.json.
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '../node_modules/@apple-protocols/airplay/dist/index.mjs');
const code = fs.readFileSync(file, 'utf8');
if (!code.includes('export const openAudioLink')) {
  for (const part of ['const audioLinks = ', 'async function streamWithTiming(']) if (!code.includes(part)) throw new Error(`apple-protocols has changed: "${part}" is missing`);
  fs.writeFileSync(file, `${code}\nexport const openAudioLink = (session, options) => audioLinks.get(session)(options);\nexport { streamWithTiming };\n`);
}
