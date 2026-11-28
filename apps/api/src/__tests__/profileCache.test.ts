import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, CUSTOMER_A, DISABLED_CUSTOMER, MEMBER_A, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;
let clock: number;
/** How many times the sign-in check, or anything else, read each profile. */
let reads: string[];

const TTL = 5000;

beforeEach(async () => {
  clock = 1_000_000;
  reads = [];
  ctx = await createTestContext({ profileCacheMs: TTL, now: () => clock });
  const findById = ctx.repos.profiles.findById;
  ctx.repos.profiles.findById = (id) => {
    reads.push(id);
    return findById(id);
  };
});

const listCampaigns = async (userId: string) =>
  request(ctx.app)
    .get('/api/v1/org/campaigns')
    .set('Authorization', await ctx.bearer(userId));

describe('the sign-in check remembering a profile for a few seconds', () => {
  it('reads the profile once for several requests, and again after the time is up', async () => {
    for (let i = 0; i < 3; i++) expect((await listCampaigns(CUSTOMER_A.id)).status).toBe(200);
    expect(reads).toEqual([CUSTOMER_A.id]);

    clock += TTL;
    expect((await listCampaigns(CUSTOMER_A.id)).status).toBe(200);
    expect(reads).toHaveLength(2);
  });

  it('shares one read between requests that arrive together', async () => {
    const answers = await Promise.all([1, 2, 3, 4].map(() => listCampaigns(CUSTOMER_A.id)));
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(reads).toEqual([CUSTOMER_A.id]);
  });

  it('still verifies the token on every request', async () => {
    expect((await listCampaigns(CUSTOMER_A.id)).status).toBe(200);
    const forged = await ctx.bearer(CUSTOMER_A.id, { untrustedKey: true });
    const res = await request(ctx.app).get('/api/v1/org/campaigns').set('Authorization', forged);
    expect(res.status).toBe(401);
  });

  it('keeps people apart', async () => {
    expect((await listCampaigns(CUSTOMER_A.id)).status).toBe(200);
    // An admin has no organization; a remembered customer must not answer for them.
    expect((await listCampaigns(ADMIN.id)).status).toBe(403);
  });

  it('locks out someone an admin disables at once, not after the time is up', async () => {
    expect((await listCampaigns(CUSTOMER_A.id)).status).toBe(200);

    const disabled = await request(ctx.app)
      .patch(`/api/v1/admin/users/${CUSTOMER_A.id}`)
      .set('Authorization', await ctx.bearer(ADMIN.id))
      .send({ disabled: true });
    expect(disabled.status).toBe(200);

    const res = await listCampaigns(CUSTOMER_A.id);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('account_disabled');
  });

  it('closes the workspace at once to a member the owner removes', async () => {
    ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
    expect((await listCampaigns(MEMBER_A.id)).status).toBe(200);

    const removed = await request(ctx.app)
      .delete(`/api/v1/org/members/${MEMBER_A.id}`)
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(removed.status).toBe(204);

    expect((await listCampaigns(MEMBER_A.id)).status).toBe(403);
  });

  it('never remembers a disabled account or a missing profile', async () => {
    for (let i = 0; i < 2; i++)
      expect((await listCampaigns(DISABLED_CUSTOMER.id)).status).toBe(403);
    const nobody = '99999999-9999-4999-8999-999999999999';
    for (let i = 0; i < 2; i++) expect((await listCampaigns(nobody)).status).toBe(401);
    expect(reads).toEqual([DISABLED_CUSTOMER.id, DISABLED_CUSTOMER.id, nobody, nobody]);
  });

  it('is off unless asked for: every request reads the profile', async () => {
    const plain = await createTestContext();
    let count = 0;
    const findById = plain.repos.profiles.findById;
    plain.repos.profiles.findById = (id) => {
      count++;
      return findById(id);
    };
    for (let i = 0; i < 2; i++) {
      await request(plain.app)
        .get('/api/v1/org/campaigns')
        .set('Authorization', await plain.bearer(CUSTOMER_A.id));
    }
    expect(count).toBe(2);
  });
});
