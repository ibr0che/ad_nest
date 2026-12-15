import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { AiContextRecording, UpdateAiContextRecordingInput } from '@adnest/shared';
import { notFound } from '../lib/errors';
import type { AuthUser } from '../types/auth';
import type { AiContextRepository, AiRunRepository, Repositories } from '../repositories/types';

/**
 * Raise by one whenever a system prompt, the account data's layout or a model answer's
 * shape changes, so a recorded context says which prompts it was made with.
 */
export const AI_PROMPT_VERSION = 10;

/** How long recorded AI contexts are kept (about 13 months). */
export const AI_CONTEXT_RETENTION_DAYS = 395;

/**
 * The AI runs repository with context recording added. When the server records contexts
 * and the organization is not opted out, a run that carries its `context` gets an id, is
 * recorded as usual, and its prompt and raw answer are saved to `ai_contexts` under that id.
 * Otherwise the context is dropped and only the run is recorded.
 *
 * Recording never gets in the way of the AI: a failed opt-out check counts as opted out (so
 * nothing is stored that might not be allowed), and a failed context write is logged.
 */
export function recordingAiRuns(
  aiRuns: AiRunRepository,
  aiContexts: AiContextRepository,
  {
    enabled,
    logger,
    newId = randomUUID,
  }: {
    enabled: boolean;
    logger: Pick<Logger, 'warn'>;
    newId?: () => string;
  },
): AiRunRepository {
  return {
    ...aiRuns,
    async insert({ context, ...run }) {
      if (!enabled || !context) return aiRuns.insert(run);
      let optedOut: boolean;
      try {
        optedOut = await aiContexts.isOptedOut(run.organization_id);
      } catch (error) {
        logger.warn({ err: error }, 'Could not check whether AI contexts may be recorded');
        optedOut = true;
      }
      if (optedOut) return aiRuns.insert(run);

      const id = run.id ?? newId();
      await aiRuns.insert({ ...run, id });
      try {
        await aiContexts.insert({
          ai_run_id: id,
          organization_id: run.organization_id,
          purpose: run.purpose,
          prompt_version: AI_PROMPT_VERSION,
          system_prompt: context.system,
          user_message: context.user,
          output: context.output ?? null,
        });
      } catch (error) {
        logger.warn({ err: error }, 'Could not record the AI context');
      }
    },
  };
}

/**
 * The admin's per-organization switch. Opting out stops new contexts being saved for that
 * organization; what was saved before stays until the retention period ends or the
 * organization is deleted. Audited.
 */
export function createAiContextAdmin(
  repos: Pick<Repositories, 'organizations' | 'aiContexts' | 'auditLog'>,
  { enabled }: { enabled: boolean },
) {
  async function status(organizationId: string): Promise<AiContextRecording> {
    if (!(await repos.organizations.findById(organizationId))) {
      throw notFound('Organization not found');
    }
    const optedOut = await repos.aiContexts.isOptedOut(organizationId);
    return { server_enabled: enabled, opted_out: optedOut, recording: enabled && !optedOut };
  }

  return {
    status,
    async update(
      actor: AuthUser,
      organizationId: string,
      input: UpdateAiContextRecordingInput,
    ): Promise<AiContextRecording> {
      const before = await status(organizationId);
      if (before.opted_out === input.opted_out) return before;
      await repos.aiContexts.setOptedOut(organizationId, input.opted_out, actor.id);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ai_context_recording.updated',
        target_type: 'organization',
        target_id: organizationId,
        metadata: { opted_out: input.opted_out },
      });
      return status(organizationId);
    },
  };
}
