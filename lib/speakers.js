'use strict';

// Turns what HomePods announce on the network into the list a user picks from. A stereo pair becomes one entry, played on its lead speaker only.

const LEAD_FLAG = 0x2000n; // set on the first speaker of the pairs seen so far, which is the one Siri answers from

function flags(txt) {
  try { return BigInt(txt.flags || 0); } catch { return 0n; }
}

function leadOf(members) {
  const rank = s => [(flags(s.txt) & LEAD_FLAG) ? 0 : 1, Number(s.txt.pgmid) || 99, s.id];
  return [...members].sort((a, b) => {
    const x = rank(a), y = rank(b);
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : 1);
  })[0];
}

/** @param results Homey mDNS discovery results: `{id, name, address, txt}` */
function listSpeakers(results) {
  const pairs = new Map(), speakers = [];
  for (const r of results) {
    const txt = r.txt || {};
    if (!r.address || !/^audioaccessory/i.test(txt.model || '')) continue;
    const s = { id: String(txt.deviceid || r.id).toLowerCase(), name: r.name || 'HomePod', address: r.address, txt };
    if (txt.tsid) pairs.set(txt.tsid, [...(pairs.get(txt.tsid) || []), s]);
    else speakers.push({ id: s.id, name: s.name, address: s.address, pair: false });
  }
  for (const [tsid, members] of pairs) {
    const lead = leadOf(members);
    speakers.push({ id: `pair:${String(tsid).toLowerCase()}`, name: lead.name, address: lead.address, pair: members.length > 1 });
  }
  // Apple adds "(2)" when a name is taken, often by something that isn't a HomePod. Hide it unless two HomePods really share the name.
  const base = n => n.replace(/ \(\d+\)$/, '');
  const count = new Map();
  for (const s of speakers) count.set(base(s.name), (count.get(base(s.name)) || 0) + 1);
  for (const s of speakers) if (count.get(base(s.name)) === 1) s.name = base(s.name);
  return speakers.sort((a, b) => a.name.localeCompare(b.name));
}

const NONE = { id: 'none', name: 'No other HomePod', description: 'Leave this box out', ids: [] };

/** Choices for a HomePod box on a Flow card. The extra boxes leave out what the other boxes already have. */
function choices(speakers, query = '', { extra = false, taken = [] } = {}) {
  const q = query.trim().toLowerCase();
  const used = new Set(taken.flatMap(idsOf));
  const list = speakers.filter(s => !extra || !used.has(s.id))
    .map(s => ({ id: s.id, name: s.name, description: s.pair ? 'Stereo pair, played on the lead speaker' : 'HomePod', ids: [s.id] }));
  if (extra) list.push(NONE);
  else if (speakers.length > 1) list.unshift({ id: 'all', name: 'All HomePods', description: 'Every HomePod in the list', ids: ['all'] });
  return list.filter(c => c.name.toLowerCase().includes(q));
}

function idsOf(choice) {
  return (choice && Array.isArray(choice.ids)) ? choice.ids : [];
}

/** The speakers chosen in one or more boxes. Empty boxes and repeats are ignored. */
function resolve(speakers, picked) {
  const ids = new Set([].concat(picked).flatMap(idsOf));
  if (ids.has('all')) return { found: speakers, missing: 0 };
  const found = speakers.filter(s => ids.has(s.id));
  return { found, missing: ids.size - found.length };
}

module.exports = { listSpeakers, choices, resolve };
