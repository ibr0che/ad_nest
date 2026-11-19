import { z } from 'zod';

export const uuidSchema = z.uuid();
export const timestampSchema = z.string().min(1);

/** Query-string pagination shared by every list endpoint. */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Envelope for list endpoints. */
export const listResponseSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    total: z.number().int().min(0),
  });
export type ListResponse<T> = { data: T[]; total: number };
