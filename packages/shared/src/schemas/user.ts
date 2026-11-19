import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';
import { organizationSchema } from './organization';

export const ROLES = ['customer', 'admin'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const profileSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema.nullable(),
  email: z.string(),
  full_name: z.string().nullable(),
  role: roleSchema,
  disabled_at: timestampSchema.nullable(),
  created_at: timestampSchema,
});
export type Profile = z.infer<typeof profileSchema>;

/** GET /me */
export const meResponseSchema = z.object({
  user: profileSchema,
  organization: organizationSchema.nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** PATCH /admin/users/:id */
export const updateUserSchema = z
  .object({
    role: roleSchema.optional(),
    disabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined || value.disabled !== undefined, {
    message: 'Provide at least one of: role, disabled',
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const userIdParamsSchema = z.object({ id: uuidSchema });
