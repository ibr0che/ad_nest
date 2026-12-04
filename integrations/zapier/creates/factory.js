'use strict';

const { ATTRIBUTION_KEYS, buildEventBody, callAdNest } = require('../lib/request');

const ATTRIBUTION_HELP = ' Leave empty when unknown; AdNest never guesses.';

/** Every field an action can offer. Each action picks the ones that make sense for it. */
const FIELDS = {
  external_id: {
    key: 'external_id',
    label: 'Record ID',
    type: 'string',
    required: true,
    helpText:
      "The record's id in the other app. It is used so the same record is never counted twice.",
  },
  source_app: {
    key: 'source_app',
    label: 'Source App',
    type: 'string',
    required: true,
    helpText: 'The app this record comes from, for example HubSpot, Typeform or Calendly.',
  },
  occurred_at: {
    key: 'occurred_at',
    label: 'Happened At',
    type: 'datetime',
    required: false,
    helpText: 'When it happened. Leave empty to use the moment AdNest receives it.',
  },
  amount: {
    key: 'amount',
    label: 'Amount',
    type: 'string',
    required: false,
    helpText:
      'A plain number in the main unit of the currency, for example 49.90. Never negative. Needs a currency.',
  },
  currency: {
    key: 'currency',
    label: 'Currency',
    type: 'string',
    required: false,
    helpText: 'The 3-letter currency code, for example USD.',
  },
  quantity: {
    key: 'quantity',
    label: 'Quantity',
    type: 'integer',
    required: false,
    helpText: 'How many units were sold.',
  },
  sku: {
    key: 'sku',
    label: 'SKU',
    type: 'string',
    required: false,
    helpText: 'The product code (SKU) in the other app.',
  },
  title: {
    key: 'title',
    label: 'Title',
    type: 'string',
    required: false,
    helpText: 'A short label: the deal, product or service, for example Annual plan.',
  },
  customer_ref: {
    key: 'customer_ref',
    label: 'Customer ID',
    type: 'string',
    required: false,
    helpText:
      "The other app's id for the customer. AdNest keeps only a one-way hash of it. Do not send names, emails or phone numbers.",
  },
  gclid: {
    key: 'gclid',
    label: 'Google Click ID (gclid)',
    type: 'string',
    required: false,
    helpText: "Google's click id from the landing page address." + ATTRIBUTION_HELP,
  },
  utm_source: {
    key: 'utm_source',
    label: 'UTM Source',
    type: 'string',
    required: false,
    helpText: 'The utm_source the visitor arrived with.' + ATTRIBUTION_HELP,
  },
  utm_medium: {
    key: 'utm_medium',
    label: 'UTM Medium',
    type: 'string',
    required: false,
    helpText: 'The utm_medium the visitor arrived with.' + ATTRIBUTION_HELP,
  },
  utm_campaign: {
    key: 'utm_campaign',
    label: 'UTM Campaign',
    type: 'string',
    required: false,
    helpText: 'The utm_campaign the visitor arrived with.' + ATTRIBUTION_HELP,
  },
  google_campaign_id: {
    key: 'google_campaign_id',
    label: 'Google Ads Campaign ID',
    type: 'string',
    required: false,
    helpText: 'The Google Ads campaign id (digits only).' + ATTRIBUTION_HELP,
  },
};

const OUTPUT_FIELDS = [
  { key: 'id', label: 'AdNest Event ID', type: 'string' },
  { key: 'duplicate', label: 'Already Recorded', type: 'boolean' },
  { key: 'attribution', label: 'Attribution', type: 'string' },
];

const SAMPLE = {
  id: '5f0c8a3e-7b1d-4c62-9a44-2e1b6d0f9c11',
  duplicate: false,
  attribution: 'none',
};

/**
 * One action that records one kind of event: POST /zapier/events with `type` fixed.
 *
 * `fields` lists the keys offered after Record ID and Source App; `attribution: true` adds
 * the five attribution fields; `overrides` changes a field for this action (required, help).
 */
function makeCreate({
  type,
  key,
  noun,
  label,
  description,
  fields,
  attribution = false,
  overrides = {},
}) {
  const keys = ['external_id', 'source_app', ...fields, ...(attribution ? ATTRIBUTION_KEYS : [])];
  const inputFields = keys.map((fieldKey) => ({ ...FIELDS[fieldKey], ...overrides[fieldKey] }));

  const perform = async (z, bundle) => {
    const body = buildEventBody(type, bundle.inputData, keys);
    // 201 (stored) and 200 (already there, `duplicate: true`) are both a success.
    return callAdNest(z, { method: 'POST', path: '/zapier/events', body });
  };

  return {
    key,
    noun,
    display: { label, description },
    operation: {
      perform,
      inputFields,
      outputFields: OUTPUT_FIELDS,
      sample: SAMPLE,
    },
  };
}

module.exports = { FIELDS, makeCreate };
