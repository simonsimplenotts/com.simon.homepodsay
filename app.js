'use strict';

const Homey = require('homey');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const Announcer = require('./lib/announcer');
const Speech = require('./lib/speech');
const { Player, withTimeout } = require('./lib/player');
const { listSpeakers, choices, resolve } = require('./lib/speakers');
const { Names } = require('./lib/names');

const BOXES = ['speaker', 'speaker2', 'speaker3', 'speaker4']; // only the first is required
const CARD_WAIT = 9000; // Homey gives up on a Flow card after about ten seconds

module.exports = class HomePodSayApp extends Homey.App {
  async onInit() {
    const log = (message, details) => this.log(message, details === undefined ? '' : typeof details === 'string' ? details : JSON.stringify(details));
    this.strategy = this.homey.discovery.getStrategy('homepod');
    this.names = new Names();
    this.unsupported = Speech.unsupported();
    if (this.unsupported) this.error(this.unsupported);
    let secret = this.homey.settings.get('secret');
    if (!secret) this.homey.settings.set('secret', secret = crypto.randomBytes(32).toString('hex'));
    this.speech = new Speech({ program: path.join(__dirname, 'speech'), folder: '/userdata/speech', secret, log });
    this.announcer = new Announcer({ speech: this.speech, player: new Player({ log }), log });

    for (const [id, level] of [['say', () => null], ['say_at_volume', args => args.volume / 100]]) {
      const card = this.homey.flow.getActionCard(id);
      card.registerRunListener(args => this.onSay(args, level(args)));
      for (const box of BOXES) {
        card.registerArgumentAutocompleteListener(box, async (query, args) => choices(listSpeakers(await this.names.refresh(this.found())), query, {
          extra: box !== BOXES[0],
          taken: BOXES.filter(b => b !== box).map(b => args && args[b]),
        }));
      }
    }
    log('ready', { freeMB: Math.floor(os.freemem() / 1048576), unsupported: this.unsupported || undefined });
  }

  found() {
    return Object.values(this.strategy.getDiscoveryResults());
  }

  async onSay(args, level) {
    const picked = BOXES.map(box => args[box]).filter(Boolean);
    if (this.unsupported) throw new Error(this.unsupported);
    const { found, missing } = resolve(listSpeakers(this.found()), picked);
    if (!found.length) throw new Error(`Could not find ${picked.map(p => p.name).join(', ') || 'the HomePod'} on your network.`);
    if (missing) this.error(`${missing} of the chosen HomePods could not be found`);
    const playing = this.announcer.say(args.text, found, level, args.busy);
    playing.catch(() => {}); // already logged; may come after the card has finished
    // A long or queued message can take longer to start than Homey waits for a card, so let the Flow carry on.
    await withTimeout(playing, CARD_WAIT, 'slow').catch(err => { if (err.message !== 'slow') throw err; });
    return true;
  }

  async onUninit() {
    if (this.speech) this.speech.stop();
  }
};
