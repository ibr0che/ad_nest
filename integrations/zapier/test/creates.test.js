'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const app = require('../app');
const { DEFAULT_API_URL } = require('../lib/request');
const { RefreshAuthError, ThrottledError, ZError, fakeZ, response } = require('./helpers');

const KEY = 'adn_at_TestToken1234567890';
const EVENTS_URL = DEFAULT_API_URL + '/api/v1/zapier/events';
const STORED = {
  id: '5f0c8a3e-7b1d-4c62-9a44-2e1b6d0f9c11',
  duplicate: false,
  attribution: 'none',
};

const EXPECTED = {
  record_lead: 'lead',
  record_sale: 'sale',
  record_conversion: 'conversion',
  record_revenue: 'revenue',
  record_expense: 'expense',
  record_booking: 'booking',
  record_customer: 'customer',
  update_inventory: 'inventory',
};

/** Enough input for any action: every required field, plus empties that must not be sent. */
function minimalInput(create) {
  const inputData = { title: '', customer_ref: null, gclid: '   ', utm_source: undefined };
  for (const field of create.operation.inputFields) {
    if (!field.required) continue;
    inputData[field.key] = field.type === 'integer' ? 3 : field.key === 'currency' ? 'USD' : '12';
  }
  return inputData;
}

async function run(key, inputData, responses = [response(201, STORED)]) {
  const bundle = { authData: { access_token: KEY }, inputData };
  const { z, calls } = fakeZ(responses, { beforeRequest: app.beforeRequest, bundle });
  const result = await app.creates[key].operation.perform(z, bundle);
  return { result, calls };
}

test('there is one action per inbound type', () => {
  assert.deepEqual(Object.keys(app.creates).sort(), Object.keys(EXPECTED).sort());
});

for (const [key, type] of Object.entries(EXPECTED)) {
  test(key + ' posts type "' + type + '" and leaves out empty fields', async () => {
    const create = app.creates[key];
    assert.equal(create.key, key);
    assert.ok(create.noun && create.display.label && create.display.description);
    assert.ok(create.operation.sample.id);

    const fields = create.operation.inputFields;
    const required = fields.filter((field) => field.required).map((field) => field.key);
    assert.ok(required.includes('external_id') && required.includes('source_app'));
    assert.equal(new Set(fields.map((field) => field.key)).size, fields.length);

    const { result, calls } = await run(key, minimalInput(create));
    assert.deepEqual(result, STORED);
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call.method, 'POST');
    assert.equal(call.url, EVENTS_URL);
    assert.equal(call.headers.Authorization, 'Bearer ' + KEY);
    assert.ok(!call.url.includes(KEY));
    assert.ok(!JSON.stringify(call.body).includes(KEY));
    assert.equal(call.body.type, type);
    assert.deepEqual(Object.keys(call.body).sort(), ['type', ...required].sort());
    assert.ok(!('attribution' in call.body));
  });
}

test('a lead from a CRM: attribution is nested and the amount is a string', async () => {
  const { calls } = await run('record_lead', {
    external_id: ' deal-4821 ',
    source_app: 'HubSpot',
    occurred_at: '2026-12-01T10:15:00+01:00',
    title: 'Website demo request',
    amount: 250,
    currency: 'usd',
    customer_ref: 'contact-991',
    gclid: 'Cj0KCQiA-test',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: '',
    google_campaign_id: 24581764012,
    type: 'sale',
    not_a_field: 'ignored',
  });
  assert.deepEqual(calls[0].body, {
    type: 'lead',
    external_id: 'deal-4821',
    source_app: 'HubSpot',
    occurred_at: '2026-12-01T10:15:00+01:00',
    title: 'Website demo request',
    amount: '250',
    currency: 'USD',
    customer_ref: 'contact-991',
    attribution: {
      gclid: 'Cj0KCQiA-test',
      utm_source: 'google',
      utm_medium: 'cpc',
      google_campaign_id: '24581764012',
    },
  });
});

test('a sale from a payment tool: amount, quantity and SKU are sent', async () => {
  const { result, calls } = await run(
    'record_sale',
    {
      external_id: 'pi_3PabcTest',
      source_app: 'Stripe',
      amount: '49.90',
      currency: 'EUR',
      quantity: 2,
      sku: 'SNOW-BEG-150',
      title: 'Beginner snowboard',
      customer_ref: 'cus_Qtest',
      utm_campaign: 'winter',
    },
    [response(201, { ...STORED, attribution: 'utm' })],
  );
  assert.equal(result.attribution, 'utm');
  assert.deepEqual(calls[0].body, {
    type: 'sale',
    external_id: 'pi_3PabcTest',
    source_app: 'Stripe',
    amount: '49.90',
    currency: 'EUR',
    quantity: 2,
    sku: 'SNOW-BEG-150',
    title: 'Beginner snowboard',
    customer_ref: 'cus_Qtest',
    attribution: { utm_campaign: 'winter' },
  });
});

test('a booking from a scheduling tool, sent twice: the duplicate (200) is a success', async () => {
  const inputData = {
    external_id: 'evt_booking_17',
    source_app: 'Calendly',
    occurred_at: '2026-12-02T15:00:00Z',
    title: 'Board fitting, 45 minutes',
    amount: '',
    currency: '',
    customer_ref: 'invitee-204',
  };
  const first = await run('record_booking', inputData);
  assert.equal(first.result.duplicate, false);

  const again = await run('record_booking', inputData, [
    response(200, { ...STORED, duplicate: true }),
  ]);
  assert.equal(again.result.duplicate, true);
  assert.equal(again.result.id, STORED.id);
  assert.deepEqual(again.calls[0].body, {
    type: 'booking',
    external_id: 'evt_booking_17',
    source_app: 'Calendly',
    occurred_at: '2026-12-02T15:00:00Z',
    title: 'Board fitting, 45 minutes',
    customer_ref: 'invitee-204',
  });
});

test('inventory needs a SKU and a quantity, and a quantity of 0 is sent', async () => {
  const fields = app.creates.update_inventory.operation.inputFields;
  const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
  assert.equal(byKey.sku.required, true);
  assert.equal(byKey.quantity.required, true);
  assert.equal(byKey.quantity.type, 'integer');
  assert.ok(!('gclid' in byKey) && !('amount' in byKey));

  const { calls } = await run('update_inventory', {
    external_id: 'stock-2026-12-02-SNOW-BEG-150',
    source_app: 'Square',
    sku: 'SNOW-BEG-150',
    quantity: 0,
  });
  assert.equal(calls[0].body.quantity, 0);
  assert.equal(calls[0].body.sku, 'SNOW-BEG-150');
});

test('the customer reference warns against personal details', () => {
  for (const create of Object.values(app.creates)) {
    const field = create.operation.inputFields.find((f) => f.key === 'customer_ref');
    if (!field) continue;
    assert.match(field.helpText, /one-way hash/);
    assert.match(field.helpText, /Do not send names, emails or phone numbers/);
  }
});

test("AdNest's error message is what the person sees", async () => {
  const refused = response(400, {
    error: { code: 'validation_error', message: 'An amount needs a currency.' },
  });
  await assert.rejects(
    run('record_sale', { external_id: 'a', source_app: 'b', amount: '5' }, [refused]),
    (error) => {
      assert.ok(error instanceof ZError);
      assert.equal(error.message, 'An amount needs a currency.');
      assert.equal(error.code, 'validation_error');
      assert.equal(error.status, 400);
      return true;
    },
  );
});

test('a 429 becomes a throttled error that waits as long as Retry-After says', async () => {
  const busy = response(
    429,
    { error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' } },
    { 'Retry-After': '42' },
  );
  await assert.rejects(
    run('record_lead', { external_id: 'a', source_app: 'b' }, [busy]),
    (error) => {
      assert.ok(error instanceof ThrottledError);
      assert.equal(error.message, 'Too many requests. Try again shortly.');
      assert.equal(error.delay, 42);
      return true;
    },
  );
});

test('a 429 without Retry-After waits a minute', async () => {
  await assert.rejects(
    run('record_lead', { external_id: 'a', source_app: 'b' }, [response(429, undefined)]),
    (error) => error instanceof ThrottledError && error.delay === 60,
  );
});

test('a 401 in a running Zap asks Zapier to refresh the token and try again', async () => {
  const refused = response(401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
  await assert.rejects(
    run('record_lead', { external_id: 'a', source_app: 'b' }, [refused]),
    (error) => error instanceof RefreshAuthError,
  );
});
