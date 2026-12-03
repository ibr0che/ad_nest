'use strict';

const { callAdNest } = require('../lib/request');

const REPORT_ONLY =
  ' This only reports what happened in AdNest; nothing in Zapier can approve or change a campaign.';

/** The same for every trigger: the fields of AdNest's outbound event. */
const OUTPUT_FIELDS = [
  { key: 'id', label: 'Event ID', type: 'string' },
  { key: 'type', label: 'Event Type', type: 'string' },
  { key: 'occurred_at', label: 'Happened At', type: 'datetime' },
  { key: 'summary', label: 'Summary', type: 'string' },
  { key: 'campaign_id', label: 'AdNest Campaign ID', type: 'string' },
  { key: 'campaign_name', label: 'Campaign Name', type: 'string' },
  {
    key: 'previous_daily_budget_micros',
    label: 'Previous Daily Budget (Micros)',
    type: 'integer',
  },
  { key: 'daily_budget_micros', label: 'Daily Budget (Micros)', type: 'integer' },
  { key: 'currency', label: 'Currency', type: 'string' },
  { key: 'status', label: 'Campaign Status', type: 'string' },
  { key: 'source', label: 'Source or Impact', type: 'string' },
  { key: 'url', label: 'Review in AdNest', type: 'string' },
];

/** Fills the fields a sample leaves out with null, as AdNest sends them. */
function fullSample(type, sample) {
  return {
    id: sample.id,
    type,
    occurred_at: sample.occurred_at,
    summary: sample.summary,
    campaign_id: null,
    campaign_name: null,
    previous_daily_budget_micros: null,
    daily_budget_micros: null,
    currency: null,
    status: null,
    source: null,
    ...sample,
  };
}

/**
 * One polling trigger: GET /zapier/triggers/<type>, newest first, at most 50, each with a
 * stable `id` that Zapier uses to act on a happening once. Asking changes nothing in AdNest.
 */
function makeTrigger({ type, noun, label, description, sample }) {
  const perform = async (z) => {
    const events = await callAdNest(z, { path: '/zapier/triggers/' + type });
    if (!Array.isArray(events)) {
      throw new z.errors.Error('AdNest did not answer with a list.', 'unexpected_answer');
    }
    return events;
  };

  return {
    key: type,
    noun,
    display: { label, description: description + REPORT_ONLY },
    operation: {
      type: 'polling',
      perform,
      outputFields: OUTPUT_FIELDS,
      sample: fullSample(type, sample),
    },
  };
}

module.exports = { OUTPUT_FIELDS, makeTrigger };
