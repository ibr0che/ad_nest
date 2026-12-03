'use strict';

const { makeCreate } = require('./factory');

const REPORT_ONLY = ' AdNest only records it; this never changes a campaign.';
const MONEY_REQUIRED = { amount: { required: true }, currency: { required: true } };

const creates = [
  makeCreate({
    type: 'lead',
    key: 'record_lead',
    noun: 'Lead',
    label: 'Record Lead',
    description: 'Records a lead from your CRM or form tool in AdNest.' + REPORT_ONLY,
    fields: ['occurred_at', 'title', 'amount', 'currency', 'customer_ref'],
    attribution: true,
    overrides: {
      amount: {
        helpText:
          'Optional: what the lead is expected to be worth, as a plain number such as 250.00. Needs a currency.',
      },
    },
  }),
  makeCreate({
    type: 'sale',
    key: 'record_sale',
    noun: 'Sale',
    label: 'Record Sale',
    description: 'Records a sale from your payment or order tool in AdNest.' + REPORT_ONLY,
    fields: ['occurred_at', 'amount', 'currency', 'quantity', 'sku', 'title', 'customer_ref'],
    attribution: true,
  }),
  makeCreate({
    type: 'conversion',
    key: 'record_conversion',
    noun: 'Conversion',
    label: 'Record Conversion',
    description:
      'Records a result that counts for your business (a signup, a call, a quote request) in AdNest.' +
      REPORT_ONLY,
    fields: ['occurred_at', 'title', 'amount', 'currency', 'customer_ref'],
    attribution: true,
  }),
  makeCreate({
    type: 'revenue',
    key: 'record_revenue',
    noun: 'Revenue',
    label: 'Record Revenue',
    description:
      'Records money received (an invoice paid, a subscription renewal) in AdNest.' + REPORT_ONLY,
    fields: ['occurred_at', 'amount', 'currency', 'title', 'customer_ref'],
    attribution: true,
    overrides: MONEY_REQUIRED,
  }),
  makeCreate({
    type: 'expense',
    key: 'record_expense',
    noun: 'Expense',
    label: 'Record Expense',
    description: 'Records a business cost from your accounting tool in AdNest.' + REPORT_ONLY,
    fields: ['occurred_at', 'amount', 'currency', 'title'],
    overrides: MONEY_REQUIRED,
  }),
  makeCreate({
    type: 'booking',
    key: 'record_booking',
    noun: 'Booking',
    label: 'Record Booking',
    description:
      'Records a booking or appointment from your scheduling tool in AdNest.' + REPORT_ONLY,
    fields: ['occurred_at', 'title', 'amount', 'currency', 'customer_ref'],
    attribution: true,
  }),
  makeCreate({
    type: 'customer',
    key: 'record_customer',
    noun: 'Customer',
    label: 'Record Customer',
    description:
      'Records that a new customer was added in another tool. AdNest keeps no name, email or phone number.' +
      REPORT_ONLY,
    fields: ['occurred_at', 'customer_ref', 'title'],
    attribution: true,
    overrides: {
      title: { helpText: 'A short label such as the plan or segment. Not the name of the person.' },
    },
  }),
  makeCreate({
    type: 'inventory',
    key: 'update_inventory',
    noun: 'Inventory Level',
    label: 'Update Inventory',
    description: 'Tells AdNest how many units of a product are in stock now.' + REPORT_ONLY,
    fields: ['sku', 'quantity', 'occurred_at', 'title'],
    overrides: {
      sku: { required: true },
      quantity: { required: true, helpText: 'How many units are in stock now.' },
      external_id: {
        helpText:
          'An id for this stock update in the other app (not just the product id, or later updates of the same product are ignored). It is used so the same update is never counted twice.',
      },
    },
  }),
];

module.exports = Object.fromEntries(creates.map((create) => [create.key, create]));
