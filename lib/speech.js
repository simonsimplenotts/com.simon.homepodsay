'use strict';

// Makes speech with our own program (native/say.cc), which exits after every message so its memory goes back to the Homey.
// Finished messages are kept, so a repeated one starts without being made again.

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const VOICE = 'cori-1'; // change when the voice or the way it is made changes, so old files are not reused
const MIN_FREE = 500 * 1048576;
const MAX_CACHE = 40 * 1048576;
const TIMEOUT = 90000;

class Speech {
  /** @param secret Goes into the file names. /userdata can be reached over the network, so they must not be guessable. */
  constructor({ program, folder, secret, log = () => {} }) {
    Object.assign(this, { program, folder, secret, log });
    fs.mkdirSync(folder, { recursive: true });
    for (const f of fs.readdirSync(folder)) if (f.endsWith('.part')) fs.rmSync(path.join(folder, f), { force: true });
  }

  /** Why this Homey can't make speech, or null when it can. */
  static unsupported() {
    if (process.platform === 'linux' && process.arch === 'arm64' && os.totalmem() > 3 * 1024 ** 3) return null;
    return 'This Homey cannot run the voice. It needs a Homey Pro (2026).';
  }

  file(sentences) {
    return path.join(this.folder, `${crypto.createHmac('sha256', this.secret).update(JSON.stringify([VOICE, sentences])).digest('hex')}.wav`);
  }

  async make(sentences) {
    const out = this.file(sentences);
    if (fs.existsSync(out)) {
      const now = new Date();
      fs.utimesSync(out, now, now);
      return { file: out, saved: true };
    }
    if (os.freemem() < MIN_FREE) throw new Error('Homey is too low on memory to make speech right now.');
    const part = `${out}.part`;
    try {
      const info = await this.run(part, sentences);
      fs.renameSync(part, out);
      this.trim(out);
      return { file: out, saved: false, info };
    } finally {
      fs.rmSync(part, { force: true });
    }
  }

  run(out, sentences) {
    const p = this.program;
    return new Promise((resolve, reject) => {
      // Homey apps have no system libraries, so the program is started through the loader it ships with.
      // They have no /dev/null either, so stdio must be pipes rather than 'ignore'.
      const child = this.child = spawn(`${p}/ld.so`, ['--library-path', `${p}/lib`, `${p}/say`, `${p}/cori`, p, out, '2', ...sentences], { env: {}, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '', stderr = '', failed;
      child.stdin.on('error', () => {});
      child.stdin.end();
      child.stdout.on('data', d => { stdout += d; });
      child.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
      child.on('error', err => { failed = err; });
      const timer = setTimeout(() => { failed = new Error('it took too long'); child.kill('SIGKILL'); }, TIMEOUT);
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        this.child = null;
        if (code === 0) { try { resolve(JSON.parse(stdout)); } catch { resolve({}); } return; }
        this.log('speech program failed', { code, signal, stderr });
        reject(new Error(`Could not make the speech: ${failed ? failed.message : `the voice program stopped (${signal || code})`}`));
      });
    });
  }

  /** Remove the least recently used messages once they take up too much room. */
  trim(keep) {
    const files = fs.readdirSync(this.folder).filter(f => f.endsWith('.wav')).map(f => { const file = path.join(this.folder, f), s = fs.statSync(file); return { file, size: s.size, used: s.mtimeMs }; }).sort((a, b) => b.used - a.used);
    let total = 0;
    for (const f of files) if ((total += f.size) > MAX_CACHE && f.file !== keep) fs.rmSync(f.file, { force: true });
  }

  stop() { if (this.child) this.child.kill('SIGKILL'); }
}

module.exports = Speech;
