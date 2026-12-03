'use strict';

const { makeTrigger } = require('./factory');

const CAMPAIGN_ID = '0b6f3c52-9d1e-4a7b-8c35-6f2a1d4e7b90';

const triggers = [
  makeTrigger({
    type: 'campaign_created',
    noun: 'Campaign',
    label: 'Campaign Created',
    description:
      'Triggers when AdNest has created a campaign in Google Ads (paused) after an owner approved it.',
    sample: {
      id: 'campaign_created:7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
      occurred_at: '2026-11-29T14:05:12.000Z',
      summary: 'AdNest created the campaign "Snowboards for Beginners - US" in Google Ads, paused.',
      campaign_id: CAMPAIGN_ID,
      campaign_name: 'Snowboards for Beginners - US',
      daily_budget_micros: 15000000,
      currency: 'USD',
      status: 'paused',
      url: 'https://adnest-web.onrender.com/app/campaigns',
    },
  }),
  makeTrigger({
    type: 'campaign_status_changed',
    noun: 'Campaign Status Change',
    label: 'Campaign Paused or Resumed',
    description: 'Triggers when an approved pause or resume of a campaign has been applied.',
    sample: {
      id: 'campaign_status_changed:2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d',
      occurred_at: '2026-11-30T09:20:41.000Z',
      summary: 'The campaign "Summer sale" was paused.',
      campaign_id: CAMPAIGN_ID,
      campaign_name: 'Summer sale',
      status: 'paused',
      url: 'https://adnest-web.onrender.com/app/approvals',
    },
  }),
  makeTrigger({
    type: 'campaign_budget_changed',
    noun: 'Campaign Budget Change',
    label: 'Campaign Budget Changed',
    description: 'Triggers when an approved change to a campaign’s daily budget has been applied.',
    sample: {
      id: 'campaign_budget_changed:9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b',
      occurred_at: '2026-11-30T16:42:03.000Z',
      summary: 'The daily budget of "Brand search" changed from 50.00 USD to 45.00 USD.',
      campaign_id: CAMPAIGN_ID,
      campaign_name: 'Brand search',
      previous_daily_budget_micros: 50000000,
      daily_budget_micros: 45000000,
      currency: 'USD',
      url: 'https://adnest-web.onrender.com/app/approvals',
    },
  }),
  makeTrigger({
    type: 'performance_alert',
    noun: 'Performance Alert',
    label: 'Performance Alert',
    description:
      'Triggers when AdNest’s account check-up finds something of high or medium importance.',
    sample: {
      id: 'performance_alert:spend_without_conversions:0b6f3c52:2026-12-01',
      occurred_at: '2026-12-01T06:00:00.000Z',
      summary: '"Returning customers" had 42 clicks and no conversions in the last 30 days.',
      campaign_id: CAMPAIGN_ID,
      campaign_name: 'Returning customers',
      source: 'high',
      url: 'https://adnest-web.onrender.com/app',
    },
  }),
  makeTrigger({
    type: 'recommendation_created',
    noun: 'Recommendation',
    label: 'New Recommendation Waiting',
    description:
      'Triggers when AdNest’s AI or rules have proposed a change that waits for an owner to decide in AdNest.',
    sample: {
      id: 'recommendation_created:4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
      occurred_at: '2026-12-01T11:15:27.000Z',
      summary:
        'AdNest suggests lowering the daily budget of "Summer sale" by 20%. It waits for an owner.',
      campaign_id: CAMPAIGN_ID,
      campaign_name: 'Summer sale',
      previous_daily_budget_micros: 30000000,
      daily_budget_micros: 24000000,
      currency: 'USD',
      source: 'rule',
      url: 'https://adnest-web.onrender.com/app/approvals',
    },
  }),
];

module.exports = Object.fromEntries(triggers.map((trigger) => [trigger.key, trigger]));
