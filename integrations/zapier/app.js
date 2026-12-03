'use strict';

/**
 * The integration without its two version strings, so the tests can load it without
 * zapier-platform-core installed. `index.js` adds the versions.
 */

const authentication = require('./authentication');
const creates = require('./creates');
const { addAuthHeader } = require('./lib/request');
const triggers = require('./triggers');

module.exports = {
  authentication,
  beforeRequest: [addAuthHeader],
  triggers,
  creates,
};
