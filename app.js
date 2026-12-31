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
const { isQuiet, loudest, localTime } = require('./lib/quiet');

const BOXES = ['speaker', 'speaker2', 'speaker3', 'speaker4']; // only the first is required
const CARD_WAIT = 9000; // Homey gives up on a Flow card, or a settings page request, after about ten seconds
const TEST = 'This is HomePod Say. If you can hear this, everything is working.';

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
    this.announcer = new Announcer({ speech: this.speech, player: new Player({ log }), prefs: () => this.prefs(), log });

    for (const [id, level] of [['say', () => null], ['say_at_volume', args => args.volume / 100], ['say_important', args => args.volume / 100]]) {
      const card = this.homey.flow.getActionCard(id);
      card.registerRunListener(args => this.onSay(args, level(args), id === 'say_important'));
      for (const box of BOXES) {
        card.registerArgumentAutocompleteListener(box, async (query, args) => choices(listSpeakers(await this.names.refresh(this.found())), query, {
          extra: box !== BOXES[0],
          taken: BOXES.filter(b => b !== box).map(b => args && args[b]),
        }));
      }
    }
    this.homey.flow.getActionCard('set_chime').registerRunListener(async ({ chime }) => { this.homey.settings.set('chime', chime); return true; });
    this.homey.flow.getConditionCard('quiet_hours').registerRunListener(async () => isQuiet(this.homey.settings.get('quiet'), this.time()));
    log('ready', { freeMB: Math.floor(os.freemem() / 1048576), unsupported: this.unsupported || undefined });
  }

  found() {
    return Object.values(this.strategy.getDiscoveryResults());
  }

  time() {
    return localTime(this.homey.clock.getTimezone());
  }

  /** The settings that apply to every message, as they are now. */
  prefs() {
    let limit = 1;
    try { limit = loudest(this.homey.settings.get('quiet'), this.time()); } catch (err) { this.error('quiet hours', err.message); }
    return { chime: this.homey.settings.get('chime'), loudest: limit };
  }

  async speakerChoices() {
    return choices(listSpeakers(await this.names.refresh(this.found()))).map(({ id, name }) => ({ id, name }));
  }

  /** @param volume Percent. Starts the test message and waits for it as long as a request may take; {@link testResult} waits on. */
  async startTest({ id, volume }) {
    if (this.testing) throw new Error('A test is already on its way.');
    if (typeof id !== 'string' || !(volume >= 5 && volume <= 100)) throw new Error('Choose a HomePod and a volume.');
    const quiet = this.prefs().loudest;
    const test = this.testing = this.say(TEST, [{ id, name: 'the HomePod', ids: [id] }], volume / 100)
      .then(() => ({ playing: true, quietVolume: quiet < volume / 100 ? Math.round(quiet * 100) : null }), err => ({ error: err.message }));
    test.then(result => { this.lastTest = result; this.testing = null; });
    return this.testResult();
  }

  async testResult() {
    if (!this.testing) return this.lastTest || { error: 'No test has been run.' };
    return withTimeout(this.testing, CARD_WAIT, 'slow').catch(() => ({ waiting: true }));
  }

  async onSay(args, level, important) {
    const playing = this.say(args.text, BOXES.map(box => args[box]).filter(Boolean), level, args.busy, important);
    playing.catch(() => {}); // already logged; may come after the card has finished
    // A long or queued message can take longer to start than Homey waits for a card, so let the Flow carry on.
    await withTimeout(playing, CARD_WAIT, 'slow').catch(err => { if (err.message !== 'slow') throw err; });
    return true;
  }

  /** @param picked Choices from the HomePod boxes. Resolves when the message starts to play. */
  async say(text, picked, level, busy, important) {
    if (this.unsupported) throw new Error(this.unsupported);
    const { found, missing } = resolve(listSpeakers(this.found()), picked);
    if (!found.length) throw new Error(`Could not find ${picked.map(p => p.name).join(', ') || 'the HomePod'} on your network.`);
    if (missing) this.error(`${missing} of the chosen HomePods could not be found`);
    return this.announcer.say(text, found, level, busy, important);
  }

  async onUninit() {
    if (this.speech) this.speech.stop();
  }
};
