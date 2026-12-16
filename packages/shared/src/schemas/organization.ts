import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

export const organizationSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1),
  created_at: timestampSchema,
  /** Null until an owner finishes the business-setup tutorial. */
  business_setup_completed_at: timestampSchema.nullable(),
});
export type Organization = z.infer<typeof organizationSchema>;

/** POST /admin/organizations */
export const createOrganizationSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(120, 'Use 120 characters or fewer'),
  })
  .strict();
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

/** PATCH /org. Owners only. */
export const updateOrganizationSchema = createOrganizationSchema;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const organizationIdParamsSchema = z.object({ id: uuidSchema });
