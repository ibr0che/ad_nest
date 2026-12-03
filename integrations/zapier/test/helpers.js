'use strict';

/**
 * A small stand-in for Zapier's `z` object, so the tests run without zapier-platform-core.
 * `z.request` records what it was asked and answers with the next canned response. Like the
 * real one, it runs the app's `beforeRequest` middleware first when given a bundle.
 */

class ZError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

class ThrottledError extends Error {
  constructor(message, delay) {
    super(message);
    this.name = 'ThrottledError';
    this.delay = delay;
  }
}

class RefreshAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RefreshAuthError';
  }
}

class ExpiredAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExpiredAuthError';
  }
}

function response(status, data, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    data,
    content: data === undefined ? '' : JSON.stringify(data),
    headers: lower,
    getHeader: (name) => lower[name.toLowerCase()],
  };
}

function fakeZ(responses, { beforeRequest = [], bundle } = {}) {
  const queue = [...responses];
  const calls = [];
  const z = {
    errors: { Error: ZError, ThrottledError, ExpiredAuthError, RefreshAuthError },
    request: async (options) => {
      let request = { ...options, headers: { ...options.headers } };
      for (const middleware of beforeRequest) {
        request = middleware(request, z, bundle);
      }
      calls.push(request);
      if (queue.length === 0) throw new Error('No canned response left for ' + request.url);
      return queue.shift();
    },
  };
  return { z, calls };
}

module.exports = { ExpiredAuthError, RefreshAuthError, ThrottledError, ZError, fakeZ, response };
