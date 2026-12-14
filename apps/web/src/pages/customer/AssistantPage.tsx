import { useCurrentUser } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import { PageHeader } from '@/components/PageHeader';

/**
 * The AI chat, on a page of its own. Owners only: it proposes changes into the approval queue,
 * and only owners decide those. What it proposes waits on the Campaigns page.
 */
export function AssistantPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';

  return (
    <>
      {/* As wide as the conversation's own column, so the two line up. */}
      <div className="mx-auto w-full max-w-3xl px-1 sm:px-4">
        <PageHeader title="AdNest AI" />
      </div>
      {isOwner ? (
        // As tall as the screen allows, so the conversation scrolls on the page itself (no card
        // around it) and the box to type in stays in view at the bottom.
        <div className="h-[calc(100svh-15.5rem)] min-h-[28rem]">
          <AiAssistant />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Only an owner of your organization can ask AdNest AI.
        </p>
      )}
    </>
  );
}
