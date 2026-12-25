'use strict';

// Asks each HomePod what it is called now. Homey keeps the name it first saw, so a renamed or moved HomePod would otherwise show its old one.

const http = require('http');

const WAIT = 1500; // speakers normally answer in about 30 ms
const KEEP = 10000; // the list is asked for again on every key typed
const MAX_BYTES = 64 * 1024;

/** The speaker's own description of itself: `{name, deviceID, ...}`. */
async function readInfo(address, port = 7000, wait = WAIT) {
  const { Plist } = await import('@apple-protocols/core/encoding');
  const body = await new Promise((resolve, reject) => {
    const req = http.get({ host: address, port, path: '/info', agent: false, signal: AbortSignal.timeout(wait) }, res => {
      const parts = [];
      let size = 0;
      res.on('data', d => { size += d.length; if (size > MAX_BYTES) req.destroy(new Error('answer too long')); else parts.push(d); });
      res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(parts)) : reject(new Error(`status ${res.statusCode}`))));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
  return Plist.parse(new Uint8Array(body).buffer);
}

class Names {
  constructor({ read = readInfo } = {}) { this.read = read; this.asked = new Map(); }

  ask(address) {
    const last = this.asked.get(address);
    if (last && Date.now() - last.at < KEEP) return last.info;
    const info = Promise.resolve(this.read(address)).catch(() => null);
    this.asked.set(address, { at: Date.now(), info });
    return info;
  }

  /** The same discovery results, with today's names. A speaker that doesn't answer keeps the name Homey has. */
  async refresh(results) {
    return Promise.all(results.map(async r => {
      const txt = r.txt || {};
      if (!r.address || !/^audioaccessory/i.test(txt.model || '')) return r;
      const info = await this.ask(r.address);
      // The address may have passed to another speaker since.
      if (!info || !info.name || String(info.deviceID).toLowerCase() !== String(txt.deviceid || r.id).toLowerCase()) return r;
      // Keep the "(2)" of a name on the network: it tells two HomePods in one room apart.
      if (String(r.name).replace(/ \(\d+\)$/, '') === info.name) return r;
      return { id: r.id, name: info.name, address: r.address, txt };
    }));
  }
}

module.exports = { Names, readInfo };
