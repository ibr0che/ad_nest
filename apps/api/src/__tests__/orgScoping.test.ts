import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../lib/errors';
import { assertOrgAccess, requireOrganizationId } from '../lib/orgScope';
import { createOrganizationService } from '../services/organizationService';
import type { AuthUser } from '../types/auth';
import {
  ADMIN,
  CUSTOMER_A,
  CUSTOMER_B,
  ORG_A,
  ORG_B,
  ORPHAN_CUSTOMER,
  createFakeRepos,
  createTestContext,
} from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await createTestContext();
});

const asUser = (p: typeof CUSTOMER_A): AuthUser => ({
  id: p.id,
  email: p.email,
  fullName: p.full_name,
  role: p.role,
  organizationId: p.organization_id,
  orgRole: p.org_role,
});

describe('GET /org scoping', () => {
  it('returns customer A their own organization', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(ORG_A);
  });

  it('returns customer B their own organization', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org')
      .set('Authorization', await ctx.bearer(CUSTOMER_B.id));
    expect(res.body).toEqual(ORG_B);
  });

  it('customer A cannot read org B by supplying its id in the request', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org')
      .query({ id: ORG_B.id, organization_id: ORG_B.id })
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id))
      .set('X-Organization-Id', ORG_B.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(ORG_A);
    // The database was only ever asked for org A.
    expect(ctx.organizationReads).toEqual([ORG_A.id]);
  });

  it('customer A cannot reach the admin listing of all organizations', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/admin/organizations')
      .set('Authorization', await ctx.bearer(CUSTOMER_A.id));
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(ORG_B.name);
  });

  it('a customer with no organization gets 403, not someone else’s data', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/org')
      .set('Authorization', await ctx.bearer(ORPHAN_CUSTOMER.id));
    expect(res.status).toBe(403);
    expect(ctx.organizationReads).toEqual([]);
  });
});

describe('organization service scoping', () => {
  it('customer A cannot read org B by id, and the database is never queried', async () => {
    const fakes = createFakeRepos();
    const service = createOrganizationService(fakes.repos);

    await expect(service.getOrganizationById(asUser(CUSTOMER_A), ORG_B.id)).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    });
    expect(fakes.organizationReads).toEqual([]);
  });

  it('customer A can read org A by id', async () => {
    const service = createOrganizationService(createFakeRepos().repos);
    await expect(service.getOrganizationById(asUser(CUSTOMER_A), ORG_A.id)).resolves.toEqual(ORG_A);
  });

  it('an admin can read any organization by id', async () => {
    const service = createOrganizationService(createFakeRepos().repos);
    await expect(service.getOrganizationById(asUser(ADMIN), ORG_B.id)).resolves.toEqual(ORG_B);
  });
});

describe('org scope helpers', () => {
  it('assertOrgAccess throws forbidden across organizations', () => {
    expect(() => assertOrgAccess(asUser(CUSTOMER_A), ORG_B.id)).toThrow(AppError);
    expect(() => assertOrgAccess(asUser(CUSTOMER_A), ORG_A.id)).not.toThrow();
  });

  it('requireOrganizationId returns the profile organization or throws', () => {
    expect(requireOrganizationId(asUser(CUSTOMER_A))).toBe(ORG_A.id);
    expect(() => requireOrganizationId(asUser(ORPHAN_CUSTOMER))).toThrow(AppError);
  });
});
