import { describe, expect, it } from 'vitest';
import { asksForLandingPage, productsNamedIn } from './landingPages';

describe('asksForLandingPage', () => {
  it.each([
    'Make a landing page for The Complete Snowboard',
    'write me two landing pages for the wax',
    'I need a new landing-page for our boots',
    'Can you build a landingpage for my best seller?',
    'landing page for the snowboard, aimed at beginners',
    'Create landing pages',
  ])('recognises %j', (message) => {
    expect(asksForLandingPage(message)).toBe(true);
  });

  it.each([
    'What makes a good landing page?',
    'Which landing page do my ads use?',
    'Create a campaign with a landing page for boots',
    'Show my landing pages',
    'Pause the Brand search campaign',
    'Make a product page',
  ])('leaves %j to the chat', (message) => {
    expect(asksForLandingPage(message)).toBe(false);
  });
});

describe('productsNamedIn', () => {
  const products = [
    { id: '1', title: 'The Complete Snowboard' },
    { id: '2', title: 'Snowboard' },
    { id: '3', title: 'Wax' },
    { id: '4', title: 'Ski Wax Deluxe' },
  ];

  it('finds a product named in the words, case ignored', () => {
    expect(productsNamedIn('landing page for ski wax deluxe', products)).toEqual([products[3]]);
  });

  it('prefers the longer title that contains a shorter one', () => {
    expect(productsNamedIn('a page for The Complete Snowboard', products)).toEqual([products[0]]);
  });

  it('ignores titles under four characters', () => {
    expect(productsNamedIn('a page for the wax', products)).toEqual([]);
  });

  it('returns every product named', () => {
    expect(productsNamedIn('pages for snowboard and ski wax deluxe', products)).toEqual([
      products[1],
      products[3],
    ]);
  });
});
