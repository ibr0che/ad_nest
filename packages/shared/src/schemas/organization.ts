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

/** An organization's name, as typed. */
export const organizationNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(120, 'Use 120 characters or fewer');

/** PATCH /org. Owners only. */
export const updateOrganizationSchema = z.object({ name: organizationNameSchema }).strict();
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const organizationIdParamsSchema = z.object({ id: uuidSchema });
