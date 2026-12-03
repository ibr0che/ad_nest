'use strict';

// The entry point Zapier loads. Both version strings are required by Zapier.
const app = require('./app');

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('zapier-platform-core').version,
  ...app,
};
