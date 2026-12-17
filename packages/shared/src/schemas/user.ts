import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';
import { organizationNameSchema, organizationSchema } from './organization';

export const ROLES = ['customer', 'admin'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/** What a customer may do inside their own organization. Meaningless without one. */
export const ORG_ROLES = ['owner', 'member'] as const;
export const orgRoleSchema = z.enum(ORG_ROLES);
export type OrgRole = z.infer<typeof orgRoleSchema>;

/**
 * Profile pictures. The web app shrinks a picture to a small square before sending it; the
 * API accepts only these types (checked from the file's own bytes) up to this size, and
 * keeps the file in this Supabase Storage bucket. A profile holds only the file's path.
 */
export const AVATAR_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AvatarContentType = (typeof AVATAR_CONTENT_TYPES)[number];
export const AVATAR_MAX_BYTES = 1_000_000;
export const AVATAR_BUCKET = 'avatars';

export const profileSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema.nullable(),
  email: z.string(),
  full_name: z.string().nullable(),
  role: roleSchema,
  org_role: orgRoleSchema,
  disabled_at: timestampSchema.nullable(),
  /** The picture's path in the avatars bucket (`<user id>/<file id>.<ext>`); null for none. */
  avatar_path: z.string().nullable(),
  created_at: timestampSchema,
});
export type Profile = z.infer<typeof profileSchema>;

/** GET /me */
export const meResponseSchema = z.object({
  user: profileSchema,
  organization: organizationSchema.nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** PATCH /me. The only thing people can change about their own profile. */
export const updateProfileSchema = z
  .object({
    full_name: z.string().trim().min(1, 'Enter your name').max(120, 'Use 120 characters or fewer'),
  })
  .strict();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** PATCH /admin/users/:id */
export const updateUserSchema = z
  .object({
    role: roleSchema.optional(),
    disabled: z.boolean().optional(),
    org_role: orgRoleSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.role !== undefined || value.disabled !== undefined || value.org_role !== undefined,
    { message: 'Provide at least one of: role, disabled, org_role' },
  );
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const userIdParamsSchema = z.object({ id: uuidSchema });

const inviteFields = {
  email: z
    .email('Enter a valid email address')
    .max(254)
    .transform((value) => value.toLowerCase()),
  full_name: z.string().trim().min(1).max(120).optional(),
};

/** POST /org/members/invite. The organization always comes from the caller's profile. */
export const inviteMemberSchema = z.object(inviteFields).strict();
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

/** POST /admin/users/invite */
export const adminInviteUserSchema = z
  .object({ ...inviteFields, organization_id: uuidSchema })
  .strict();
export type AdminInviteUserInput = z.infer<typeof adminInviteUserSchema>;

/**
 * POST /admin/organizations. Every organization starts with an owner: the person named here
 * is invited with it, and as the first person in it becomes its owner.
 */
export const createOrganizationSchema = z
  .object({ name: organizationNameSchema, owner: z.object(inviteFields).strict() })
  .strict();
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

/** PATCH /org/members/:id. Owners only. */
export const updateMemberSchema = z.object({ org_role: orgRoleSchema }).strict();
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
