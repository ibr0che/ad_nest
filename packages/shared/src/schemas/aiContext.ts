import { z } from 'zod';

/**
 * GET/PUT /admin/organizations/:id/ai-context-recording. Whether this organization's AI
 * calls (prompt and answer) are saved. `server_enabled` is AI_CONTEXT_RECORDING: when it is
 * off nothing is saved for anyone, whatever the organization's setting.
 */
export const aiContextRecordingSchema = z.object({
  server_enabled: z.boolean(),
  opted_out: z.boolean(),
  /** What happens now: the server records and the organization is not opted out. */
  recording: z.boolean(),
});
export type AiContextRecording = z.infer<typeof aiContextRecordingSchema>;

export const updateAiContextRecordingSchema = z.object({ opted_out: z.boolean() }).strict();
export type UpdateAiContextRecordingInput = z.infer<typeof updateAiContextRecordingSchema>;
