'use strict';

// Used by the settings page.

module.exports = {
  async getSpeakers({ homey }) { return homey.app.speakerChoices(); },
  async startTest({ homey, body }) { return homey.app.startTest(body || {}); },
  async getTest({ homey }) { return homey.app.testResult(); },
};
