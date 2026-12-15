import { describe, expect, it, vi } from 'vitest';
import { fetchPageText, pageText } from '../lib/webpage';

const html = (body: string) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
// A name that is localhost resolves to this machine, as it does for real.
const publicHost = async (host: string) => [host === 'localhost' ? '127.0.0.1' : '93.184.216.34'];

describe('pageText', () => {
  it('keeps the title, description and visible words, and drops scripts and tags', () => {
    const text = pageText(`<html><head><title>Roofs &amp; More</title>
      <meta name="description" content="Roof repair in San Diego"><script>evil()</script></head>
      <body><style>p{}</style><h1>Fast repairs</h1><p>Call us <b>today</b></p></body></html>`);
    expect(text).toBe('Roofs & More\nRoof repair in San Diego\nFast repairs\nCall us today');
  });

  it('cuts long pages to 3000 characters', () => {
    expect(pageText(`<p>${'a'.repeat(9000)}</p>`)).toHaveLength(3000);
  });
});

describe('fetchPageText', () => {
  it('reads one public page', async () => {
    const fetchMock = vi.fn(async () => html('<h1>Hello</h1>'));
    const text = await fetchPageText('https://shop.example.com', {
      fetch: fetchMock as never,
      resolve: publicHost,
    });
    expect(text).toBe('Hello');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    'http://localhost/',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'https://shop.example.com:8443/',
    'https://user:pass@shop.example.com/',
    'ftp://shop.example.com/',
  ])('refuses %s without fetching', async (address) => {
    const fetchMock = vi.fn();
    await expect(
      fetchPageText(address, { fetch: fetchMock as never, resolve: publicHost }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a name that resolves to a private address', async () => {
    const fetchMock = vi.fn();
    await expect(
      fetchPageText('https://sneaky.example.com', {
        fetch: fetchMock as never,
        resolve: async () => ['10.0.0.5'],
      }),
    ).rejects.toThrow(/public websites/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks a redirect again and refuses one into a private address', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } }),
    );
    await expect(
      fetchPageText('https://shop.example.com', { fetch: fetchMock as never, resolve: publicHost }),
    ).rejects.toThrow(/public websites/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows a redirect to another public page', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 301, headers: { location: 'https://www.shop.example.com/' } }),
      )
      .mockResolvedValueOnce(html('<p>Moved</p>'));
    const text = await fetchPageText('https://shop.example.com', {
      fetch: fetchMock as never,
      resolve: publicHost,
    });
    expect(text).toBe('Moved');
  });

  it('refuses a page that is not HTML and one that errors', async () => {
    await expect(
      fetchPageText('https://shop.example.com/a.pdf', {
        fetch: (async () =>
          new Response('%PDF', { headers: { 'content-type': 'application/pdf' } })) as never,
        resolve: publicHost,
      }),
    ).rejects.toThrow(/not a web page/);
    await expect(
      fetchPageText('https://shop.example.com', {
        fetch: (async () => new Response('no', { status: 404 })) as never,
        resolve: publicHost,
      }),
    ).rejects.toThrow(/error \(404\)/);
  });
});
