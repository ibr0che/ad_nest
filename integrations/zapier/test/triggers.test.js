'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const app = require('../app');
const { DEFAULT_API_URL } = require('../lib/request');
const { ThrottledError, ZError, fakeZ, response } = require('./helpers');

const KEY = 'adn_at_TestToken1234567890';
const bundle = { authData: { access_token: KEY }, inputData: {} };

const EXPECTED = {
  campaign_created: 'Campaign Created',
  campaign_status_changed: 'Campaign Paused or Resumed',
  campaign_budget_changed: 'Campaign Budget Changed',
  performance_alert: 'Performance Alert',
  recommendation_created: 'New Recommendation Waiting',
};

const OUTBOUND_KEYS = [
  'id',
  'type',
  'occurred_at',
  'summary',
  'campaign_id',
  'campaign_name',
  'previous_daily_budget_micros',
  'daily_budget_micros',
  'currency',
  'status',
  'source',
  'url',
];

function events(type) {
  return [
    { ...app.triggers[type].operation.sample, id: type + ':newer' },
    { ...app.triggers[type].operation.sample, id: type + ':older' },
  ];
}

async function run(type, responses) {
  const { z, calls } = fakeZ(responses, { beforeRequest: app.beforeRequest, bundle });
  const result = await app.triggers[type].operation.perform(z, bundle);
  return { result, calls };
}

test('there is one trigger per outbound type', () => {
  assert.deepEqual(Object.keys(app.triggers).sort(), Object.keys(EXPECTED).sort());
});

for (const [type, label] of Object.entries(EXPECTED)) {
  test(type + ' asks its own path and returns items with ids', async () => {
    const trigger = app.triggers[type];
    assert.equal(trigger.key, type);
    assert.equal(trigger.display.label, label);
    assert.equal(trigger.operation.type, 'polling');

    const { result, calls } = await run(type, [response(200, events(type))]);
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.method, 'GET');
    assert.equal(call.url, DEFAULT_API_URL + '/api/v1/zapier/triggers/' + type);
    assert.equal(call.headers.Authorization, 'Bearer ' + KEY);
    assert.ok(!call.url.includes(KEY));
    assert.equal(call.params, undefined);
    assert.equal(call.body, undefined);

    assert.deepEqual(
      result.map((item) => item.id),
      [type + ':newer', type + ':older'],
    );
  });

  test(type + ' says it only reports, and has a full sample and labelled fields', () => {
    const { display, operation } = app.triggers[type];
    assert.match(display.description, /^Triggers when /);
    assert.match(display.description, /only reports what happened in AdNest/);
    assert.match(display.description, /nothing in Zapier can approve or change a campaign/);

    assert.deepEqual(Object.keys(operation.sample).sort(), [...OUTBOUND_KEYS].sort());
    assert.equal(operation.sample.type, type);
    assert.ok(typeof operation.sample.id === 'string' && operation.sample.id !== '');
    assert.ok(!Number.isNaN(Date.parse(operation.sample.occurred_at)));
    assert.match(operation.sample.url, /^https:\/\//);

    assert.deepEqual(
      operation.outputFields.map((field) => field.key),
      OUTBOUND_KEYS,
    );
    for (const field of operation.outputFields) {
      assert.ok(field.label, field.key + ' needs a label');
    }
  });
}

test('an empty list is fine', async () => {
  const { result } = await run('performance_alert', [response(200, [])]);
  assert.deepEqual(result, []);
});

test('an answer that is not a list is an error', async () => {
  await assert.rejects(run('campaign_created', [response(200, { data: [] })]), ZError);
});

test('a 429 on a trigger becomes a throttled error', async () => {
  const busy = response(
    429,
    { error: { code: 'rate_limited', message: 'Too many requests.' } },
    { 'Retry-After': '120' },
  );
  await assert.rejects(run('recommendation_created', [busy]), (error) => {
    assert.ok(error instanceof ThrottledError);
    assert.equal(error.delay, 120);
    return true;
  });
});

test("AdNest's message is shown for other failures", async () => {
  const broken = response(500, { error: { code: 'internal', message: 'Something went wrong.' } });
  await assert.rejects(run('campaign_budget_changed', [broken]), (error) => {
    assert.ok(error instanceof ZError);
    assert.equal(error.message, 'Something went wrong.');
    assert.equal(error.status, 500);
    return true;
  });
});
