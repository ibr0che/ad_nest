import { z } from 'zod';
import { timestampSchema, uuidSchema } from './common';

export const organizationSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1),
  created_at: timestampSchema,
});
export type Organization = z.infer<typeof organizationSchema>;
