import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, MEMBER_A, ORG_A, createTestContext } from './helpers';

type Context = Awaited<ReturnType<typeof createTestContext>>;
let ctx: Context;

beforeEach(async () => {
  ctx = await createTestContext();
  ctx.profiles.set(MEMBER_A.id, { ...MEMBER_A });
});

/** The first bytes of each accepted type, padded: enough for the type check. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(32).fill(0)]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(32).fill(0)]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x20, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
  Buffer.alloc(24),
]);

const upload = async (userId: string, body: Buffer | string, type: string) =>
  request(ctx.app)
    .put('/api/v1/me/avatar')
    .set('Authorization', await ctx.bearer(userId))
    .set('Content-Type', type)
    .send(body);

const remove = async (userId: string) =>
  request(ctx.app)
    .delete('/api/v1/me/avatar')
    .set('Authorization', await ctx.bearer(userId));

const PATH = new RegExp(`^${MEMBER_A.id}/[0-9a-f-]{36}\\.(png|jpg|webp)$`);

describe('PUT /me/avatar', () => {
  it('stores a picture under a new random path, sets it on the profile and records it', async () => {
    const res = await upload(MEMBER_A.id, WEBP, 'image/webp');

    expect(res.status).toBe(200);
    expect(res.body.avatar_path).toMatch(PATH);
    expect(res.body.avatar_path.endsWith('.webp')).toBe(true);
    expect(ctx.profiles.get(MEMBER_A.id)?.avatar_path).toBe(res.body.avatar_path);
    expect(ctx.avatarFiles.get(res.body.avatar_path)).toEqual({
      contentType: 'image/webp',
      size: WEBP.byteLength,
    });
    expect(ctx.auditEntries).toEqual([
      {
        organization_id: ORG_A.id,
        actor_id: MEMBER_A.id,
        action: 'user.avatar_updated',
        target_type: 'user',
        target_id: MEMBER_A.id,
        metadata: { email: MEMBER_A.email },
      },
    ]);
  });

  it('accepts PNG and JPEG too, and replaces the old picture with a new address', async () => {
    const first = (await upload(MEMBER_A.id, PNG, 'image/png')).body.avatar_path as string;
    const second = (await upload(MEMBER_A.id, JPEG, 'image/jpeg')).body.avatar_path as string;

    expect(first.endsWith('.png')).toBe(true);
    expect(second.endsWith('.jpg')).toBe(true);
    expect(second).not.toBe(first);
    expect(ctx.avatarFiles.has(first)).toBe(false);
    expect([...ctx.avatarFiles.keys()]).toEqual([second]);
  });

  it('judges the type from the file itself, not from what the browser says', async () => {
    const html = Buffer.from('<svg onload="alert(1)"></svg>');
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      const res = await upload(MEMBER_A.id, html, type);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/PNG, JPEG or WebP/);
    }
    expect(ctx.avatarFiles.size).toBe(0);
    expect(ctx.profiles.get(MEMBER_A.id)?.avatar_path).toBeNull();
    expect(ctx.auditEntries).toHaveLength(0);
  });

  it('refuses other kinds of upload, empty files and files over 1 MB', async () => {
    expect((await upload(MEMBER_A.id, '<svg/>', 'image/svg+xml')).status).toBe(400);
    expect((await upload(MEMBER_A.id, JSON.stringify({ a: 1 }), 'application/json')).status).toBe(
      400,
    );
    expect((await upload(MEMBER_A.id, Buffer.alloc(0), 'image/png')).status).toBe(400);
    const huge = Buffer.concat([PNG, Buffer.alloc(1_000_001)]);
    expect((await upload(MEMBER_A.id, huge, 'image/png')).status).toBe(413);
    expect(ctx.avatarFiles.size).toBe(0);
  });

  it('works for an admin, who has no organization', async () => {
    const res = await upload(ADMIN.id, PNG, 'image/png');
    expect(res.status).toBe(200);
    expect(ctx.auditEntries[0]?.organization_id).toBeNull();
  });

  it('needs a signed-in person', async () => {
    const res = await request(ctx.app)
      .put('/api/v1/me/avatar')
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(res.status).toBe(401);
  });

  it('leaves the profile as it was when storing the file fails', async () => {
    ctx.avatarFileBehaviour.failUpload = true;
    const res = await upload(MEMBER_A.id, PNG, 'image/png');
    expect(res.status).toBe(500);
    expect(ctx.profiles.get(MEMBER_A.id)?.avatar_path).toBeNull();
    expect(ctx.auditEntries).toHaveLength(0);
  });
});

describe('DELETE /me/avatar', () => {
  it('removes the picture and its file, and records it', async () => {
    const path = (await upload(MEMBER_A.id, PNG, 'image/png')).body.avatar_path as string;

    const res = await remove(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body.avatar_path).toBeNull();
    expect(ctx.avatarFiles.has(path)).toBe(false);
    expect(ctx.auditEntries.map((entry) => entry.action)).toEqual([
      'user.avatar_updated',
      'user.avatar_removed',
    ]);
  });

  it('does nothing, and records nothing, when there is no picture', async () => {
    const res = await remove(MEMBER_A.id);
    expect(res.status).toBe(200);
    expect(res.body.avatar_path).toBeNull();
    expect(ctx.auditEntries).toHaveLength(0);
  });
});
