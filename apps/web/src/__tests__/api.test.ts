import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from '@/lib/api';

const ORG = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Org A',
  created_at: '2026-01-01T00:00:00.000Z',
  business_setup_completed_at: null,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function clientWith(fetchImpl: typeof fetch, token: string | null = 'token-123') {
  return createApiClient({
    baseUrl: 'http://api.test',
    getToken: async () => token,
    fetch: fetchImpl,
  });
}

describe('api client', () => {
  it('sends the access token as a bearer header and parses the response', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(200, ORG));
    const result = await clientWith(fetchMock).getOrg();

    expect(result).toEqual(ORG);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/api/v1/org');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token-123');
  });

  it('does not call the API at all when there is no session', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(clientWith(fetchMock, null).getOrg()).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns the API error format into an ApiError', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(403, { error: { code: 'forbidden', message: 'Nope' } }),
    );
    const error = await clientWith(fetchMock)
      .getOrg()
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: 'forbidden', message: 'Nope' });
  });

  it('copes with a non-JSON error response', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('<html>', { status: 502 }));
    await expect(clientWith(fetchMock).getOrg()).rejects.toMatchObject({
      status: 502,
      code: 'unknown_error',
    });
  });

  it('reports a network failure', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(clientWith(fetchMock).getOrg()).rejects.toMatchObject({ code: 'network_error' });
  });

  it('rejects a success response that does not match the shared schema', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(200, { id: 'not-a-uuid' }));
    await expect(clientWith(fetchMock).getOrg()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('sends PATCH bodies as JSON and paging as query parameters', async () => {
    const profile = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      organization_id: ORG.id,
      email: 'a@example.com',
      full_name: null,
      role: 'admin',
      org_role: 'member',
      disabled_at: null,
      avatar_path: null,
      created_at: '2026-01-01T00:00:00.000Z',
    };
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'PATCH'
        ? jsonResponse(200, profile)
        : jsonResponse(200, { data: [profile], total: 1 }),
    );
    const client = clientWith(fetchMock);

    await client.admin.updateUser(profile.id, { role: 'admin' });
    const [patchUrl, patchInit] = fetchMock.mock.calls[0]!;
    expect(String(patchUrl)).toBe(`http://api.test/api/v1/admin/users/${profile.id}`);
    expect(patchInit?.method).toBe('PATCH');
    expect(patchInit?.body).toBe('{"role":"admin"}');

    await client.admin.listUsers({ limit: 25, offset: 50 });
    expect(String(fetchMock.mock.calls[1]![0])).toBe(
      'http://api.test/api/v1/admin/users?limit=25&offset=50',
    );
  });
});
