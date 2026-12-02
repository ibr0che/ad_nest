import { useCurrentUser } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import { PageHeader } from '@/components/PageHeader';

/**
 * The AI chat, on a page of its own. Owners only: it proposes changes into the approval queue,
 * and only owners decide those. What it proposes waits on the Approvals page.
 */
export function AssistantPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';

  return (
    <>
      <PageHeader title="AdNest AI" />
      {isOwner ? (
        // As tall as the screen allows, so the conversation scrolls inside the card and the box
        // to type in stays in view.
        <div className="h-[calc(100svh-13rem)] min-h-[28rem] overflow-hidden rounded-3xl border bg-card shadow-xs">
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
