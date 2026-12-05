import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { UsageNote } from '@/components/UsageNote';
import { ArrowUpIcon } from '@/components/icons';
import { BrandLogo } from '@/components/BrandName';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  asksForNewCampaign,
  CAMPAIGN_PLAN_BRIEF_MAX,
  MAX_AI_REQUEST_LENGTH,
  type AiExchange,
  type AiReview,
  type AiSkippedSuggestion,
  type ApprovalRequest,
  type CampaignPlan,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import { DiscardPlanButton } from '@/components/DiscardPlanButton';
import { Button } from '@/components/ui/button';
import {
  useAiConversation,
  useAiSuggestionStatus,
  useAskAi,
  useCampaigns,
  useCampaignPlans,
  useGenerateCampaignPlan,
  usePlanAllows,
  useProposeCampaignPlan,
  useSuggestApprovals,
  useWaitingApprovals,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { errorMessage, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

/**
 * Where waiting changes are decided and campaign plans are listed and edited: the Campaigns
 * page's "Awaiting approval" tab.
 */
const PLANS_PATH = '/app/campaigns?view=waiting';

/** The readable column the conversation and the box to type in share. */
const COLUMN = 'mx-auto w-full max-w-3xl px-1 sm:px-4';

/** Things to ask when the conversation is empty. Pressing one fills the box; nothing is sent. */
const STARTERS = [
  'Which campaigns need my attention?',
  'Why is my most expensive campaign expensive?',
  'Pause the campaigns with no conversions this month',
  'Create a campaign for my best-selling product',
];

/** Whole seconds since `running` became true; 0 while it is false. */
function useElapsedSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => {
      clearInterval(timer);
      setSeconds(0);
    };
  }, [running]);
  return seconds;
}

/** One thing the AI said: its answer to a typed request, or a review of every campaign. */
type AiEntry = {
  created_at: string;
  model: string;
  /** What the owner typed; null for a review of every campaign. */
  request: string | null;
  text: string | null;
  skipped: AiSkippedSuggestion[];
  created: number;
  /** True when the request got no answer; `text` is then the reason. */
  failed?: boolean;
  /** The changes themselves, known only for an answer received since the page opened. */
  changes?: ApprovalRequest[];
  /** A campaign plan written for a request to create a campaign. */
  plan?: CampaignPlan;
};

/** What the owner asked: the only bubble in the conversation. */
function Asked({ children }: { children: ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] rounded-3xl rounded-br-lg bg-primary px-4 py-2 text-sm whitespace-pre-line text-primary-foreground">
      {children}
    </p>
  );
}

/** AdNest's logo in a small circle, beside everything the AI says. */
function AiMark() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-card">
      <BrandLogo className="icon size-5" />
    </span>
  );
}

/** What the AI said: plain text across the column, with when and which model underneath. */
function Answer({ children, meta }: { children: ReactNode; meta: ReactNode }) {
  return (
    <div className="flex gap-3">
      <AiMark />
      <div className="min-w-0 flex-1 space-y-3 pt-1 text-sm leading-relaxed">
        {children}
        <p className="text-xs text-muted-foreground">{meta}</p>
      </div>
    </div>
  );
}

/**
 * The changes an answer added to the approval list: how many, each one in plain words when
 * known (an answer received since the page opened), and where to decide them.
 */
function ProposedChanges({ count, changes }: { count: number; changes?: ApprovalRequest[] }) {
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {count} {count === 1 ? 'change' : 'changes'} added for approval
        </p>
        <Button asChild size="sm" variant="outline" className="rounded-full">
          <Link to={PLANS_PATH}>Review in Campaigns</Link>
        </Button>
      </div>
      {changes && changes.length > 0 ? (
        <div className="divide-y border-t">
          {changes.map((change) => (
            <div key={change.id} className="space-y-0.5 pt-3 pb-3 last:pb-0">
              <p className="font-medium">{change.campaign_name}</p>
              <p>{describeApproval(change)}</p>
              {change.reason ? <p className="text-muted-foreground">{change.reason}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A request for a new campaign, answered by the campaign planner rather than the chat: the
 * plan in short, with the button that asks for it to be created in Google Ads, paused.
 * Reads the plan list so its status follows what happens on the Campaigns page.
 */
function PlanExchange({ entry, plan: written }: { entry: AiEntry; plan: CampaignPlan }) {
  const plans = useCampaignPlans();
  const propose = useProposeCampaignPlan();
  const canCreateInGoogle = usePlanAllows('CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE');
  const record = plans.data?.data.find((p) => p.id === written.id) ?? written;
  const { plan, checks } = record;
  const notDone = checks.launch_requirements.filter((r) => !r.done);
  const keywords = plan.ad_groups.reduce((sum, g) => sum + g.keywords.length, 0);
  return (
    <li className="space-y-4">
      <Asked>{entry.request}</Asked>
      <Answer meta={`${formatDateTime(entry.created_at)} · ${record.model}`}>
        <p>
          I built a campaign plan for this: <strong>{plan.name}</strong>, a Search campaign with{' '}
          {plan.ad_groups.length} {plan.ad_groups.length === 1 ? 'ad group' : 'ad groups'},{' '}
          {keywords} {keywords === 1 ? 'keyword' : 'keywords'} and an ad for each group.
        </p>
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            <li>
              Budget:{' '}
              {plan.daily_budget_micros === null
                ? 'not set yet'
                : `${formatMoney(plan.daily_budget_micros, plan.currency)} a day`}
            </li>
            <li>Ad groups: {plan.ad_groups.map((g) => g.name).join(', ')}</li>
            <li>
              Where: {plan.locations.length > 0 ? plan.locations.join(', ') : 'no locations yet'}
            </li>
          </ul>
          {record.status === 'draft' && notDone.length > 0 ? (
            <div>
              <p className="font-medium">Needed before it can be created:</p>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {notDone.map((r) => (
                  <li key={r.what}>
                    {r.what}. {r.why}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {record.status === 'proposed' ? (
            <p>Waiting for your approval on the Campaigns page. Nothing is in Google Ads yet.</p>
          ) : record.status === 'created' ? (
            <p>Created in Google Ads, paused. Launch it from the plan when you are ready.</p>
          ) : record.status === 'discarded' ? (
            <p>This plan was discarded.</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {record.status === 'draft' ? (
              canCreateInGoogle === false ? (
                <UpgradePrompt compact capabilities={['CAMPAIGN_CREATION', 'GOOGLE_ADS_WRITE']}>
                  Create the plan in Google Ads, paused, after your approval.
                </UpgradePrompt>
              ) : (
                <Button
                  size="sm"
                  variant="approve"
                  disabled={propose.isPending}
                  onClick={() =>
                    propose.mutate(record.id, {
                      onSuccess: () =>
                        toast.success('Sent for approval: approve it on the Campaigns page'),
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                >
                  {propose.isPending ? 'Checking with Google…' : 'Create in Google Ads (paused)'}
                </Button>
              )
            ) : null}
            <DiscardPlanButton plan={record} />
            <Link to={PLANS_PATH} className="text-xs font-medium underline">
              See or edit the whole plan
            </Link>
          </div>
        </div>
      </Answer>
    </li>
  );
}

/** A request that got no answer: shown in the conversation, not only as a passing notice. */
function FailedExchange({ entry }: { entry: AiEntry }) {
  return (
    <li className="space-y-4">
      <Asked>{entry.request ?? 'Review all my campaigns'}</Asked>
      <Answer meta={`Nothing was changed. ${formatDateTime(entry.created_at)}`}>
        <div className="space-y-1 rounded-2xl border border-destructive/40 bg-destructive/10 p-4">
          <p className="font-medium text-destructive">The AI could not answer this.</p>
          <p className="whitespace-pre-line">{entry.text}</p>
        </div>
      </Answer>
    </li>
  );
}

function Exchange({ entry }: { entry: AiEntry }) {
  if (entry.failed) return <FailedExchange entry={entry} />;
  if (entry.plan) return <PlanExchange entry={entry} plan={entry.plan} />;
  return (
    <li className="space-y-4">
      <Asked>{entry.request ?? 'Review all my campaigns'}</Asked>
      <Answer
        meta={`${entry.created === 0 ? 'No changes proposed. ' : ''}${formatDateTime(entry.created_at)} · ${entry.model}`}
      >
        {entry.text ? (
          <p className="whitespace-pre-line">{entry.text}</p>
        ) : entry.skipped.length === 0 && entry.created === 0 ? (
          <p>The AI gave no answer to this. Nothing was changed.</p>
        ) : null}
        {entry.skipped.length > 0 ? (
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {entry.skipped.map((item, index) => (
              <li key={index}>
                Left out: {item.campaign_name ?? 'Unknown campaign'}, {item.why}
              </li>
            ))}
          </ul>
        ) : null}
        {entry.created > 0 ? (
          <ProposedChanges count={entry.created} changes={entry.changes} />
        ) : null}
      </Answer>
    </li>
  );
}

function Assistant() {
  const ai = useAiSuggestionStatus();
  const suggest = useSuggestApprovals();
  const ask = useAskAi();
  const generatePlan = useGenerateCampaignPlan();
  // Their names tell a request for a new campaign from one about a campaign that exists.
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const conversation = useAiConversation(true);
  // The waiting changes in the order the page numbers them, sent with each request so that
  // "reject 2" means the second one on screen.
  const waiting = useWaitingApprovals();
  const waitingCount = waiting.data?.total ?? 0;
  const [message, setMessage] = useState('');
  /** What was just received, shown until the saved copy of it has been fetched. */
  const [freshReview, setFreshReview] = useState<AiReview | null>(null);
  const [freshExchange, setFreshExchange] = useState<AiExchange | null>(null);
  /** The changes the newest answer proposed, matched to its entry by request and text. */
  const [freshChanges, setFreshChanges] = useState<{
    request: string | null;
    text: string | null;
    items: ApprovalRequest[];
  } | null>(null);
  /** The last request or review that failed, and why. Kept until the next one is sent. */
  const [failure, setFailure] = useState<AiEntry | null>(null);
  /**
   * Campaign plans written from this chat since the page opened. Not part of the saved
   * conversation: the plans themselves are listed on the Campaigns page.
   */
  const [planEntries, setPlanEntries] = useState<AiEntry[]>([]);
  const thread = useRef<HTMLDivElement>(null);

  // Only a definite "no" disables the controls; while unknown, pressing gives the real reason.
  const aiOff = ai.data?.enabled === false;
  // One call to the model at a time: a local model cannot do two at once.
  const busy = suggest.isPending || ask.isPending || generatePlan.isPending;
  const elapsed = useElapsedSeconds(busy);

  // What was just received is shown until the saved list contains it. If saving failed it
  // is not there, so the fresh copy stays visible beside the older saved ones.
  const lastSaved = ai.data?.last_review ?? null;
  const review =
    freshReview && lastSaved?.summary !== freshReview.summary ? freshReview : lastSaved;
  const saved = conversation.data?.data ?? [];
  const exchanges =
    freshExchange &&
    !saved.some(
      (exchange) =>
        exchange.request === freshExchange.request && exchange.answer === freshExchange.answer,
    )
      ? [...saved, freshExchange]
      : saved;
  // Oldest first, as in a chat: typed requests and reviews of every campaign in one thread.
  const entries: AiEntry[] = [
    ...exchanges.map((exchange) => ({
      created_at: exchange.created_at,
      model: exchange.model,
      request: exchange.request,
      text: exchange.answer,
      skipped: exchange.skipped,
      created: exchange.proposals_created,
    })),
    ...(review
      ? [
          {
            created_at: review.created_at,
            model: review.model,
            request: null,
            text: review.summary,
            skipped: review.skipped,
            created: review.proposals_created,
          },
        ]
      : []),
    ...planEntries,
    ...(failure ? [failure] : []),
  ]
    .map((entry) =>
      freshChanges && entry.request === freshChanges.request && entry.text === freshChanges.text
        ? { ...entry, changes: freshChanges.items }
        : entry,
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Keep the newest message in view, including when older ones arrive after it.
  const newest = entries.at(-1)?.created_at;
  const count = entries.length;
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [newest, count, busy]);

  /** Builds a campaign plan from the owner's words and shows it in the conversation. */
  function buildPlan(text: string) {
    generatePlan.mutate(
      { brief: text.slice(0, CAMPAIGN_PLAN_BRIEF_MAX) },
      {
        onSuccess: (plan) => {
          setPlanEntries((list) => [
            ...list,
            {
              created_at: new Date().toISOString(),
              model: plan.model,
              request: text,
              text: null,
              skipped: [],
              created: 0,
              plan,
            },
          ]);
          setMessage('');
          toast.success(
            plan.status === 'proposed'
              ? 'Campaign plan built and sent for your approval'
              : 'Campaign plan ready to review',
          );
        },
        onError: (error) => {
          setFailure({
            created_at: new Date().toISOString(),
            model: ai.data?.model ?? 'AI',
            request: text,
            text: errorMessage(error),
            skipped: [],
            created: 0,
            failed: true,
          });
          toast.error(errorMessage(error));
        },
      },
    );
  }

  function send() {
    const text = message.trim();
    if (!text || busy || aiOff) return;
    setFailure(null);
    // The chat cannot create a campaign; the campaign planner writes all of it (ad groups,
    // keywords, ads), so a request for one, or for ad groups or ads for something new, goes
    // there. The API checks and meters it as usual.
    const names = campaigns.data?.data.map((campaign) => campaign.name) ?? [];
    if (asksForNewCampaign(text, names)) {
      buildPlan(text);
      return;
    }
    const listed = waiting.data?.data.map((request) => request.id);
    ask.mutate(
      { message: text, waiting: listed && listed.length > 0 ? listed : undefined },
      {
        onSuccess: (result) => {
          // Words the patterns above did not recognise, but the AI did: the API says the
          // request is for a new campaign, so the planner builds it from the same words.
          if (result.handoff === 'campaign_plan') {
            buildPlan(text);
            return;
          }
          setFreshExchange({
            created_at: new Date().toISOString(),
            model: ai.data?.model ?? 'AI',
            request: text,
            answer: result.answer,
            skipped: result.skipped,
            proposals_created: result.created.length,
          });
          setFreshChanges({ request: text, text: result.answer, items: result.created });
          setMessage('');
          const count = result.created.length;
          const rejected = result.rejected.length;
          const parts = [
            rejected > 0 ? `${rejected} ${rejected === 1 ? 'change' : 'changes'} rejected` : '',
            count > 0
              ? `${count} ${count === 1 ? 'change' : 'changes'} added for your approval`
              : '',
          ].filter(Boolean);
          toast.success(parts.length > 0 ? parts.join(', ') : 'The AI answered');
        },
        onError: (error) => {
          // The reason stays in the conversation: a notice alone is gone in a few seconds.
          setFailure({
            created_at: new Date().toISOString(),
            model: ai.data?.model ?? 'AI',
            request: text,
            text: errorMessage(error),
            skipped: [],
            created: 0,
            failed: true,
          });
          toast.error(errorMessage(error));
        },
      },
    );
  }

  function reviewAll() {
    setFailure(null);
    suggest.mutate(undefined, {
      onSuccess: (result) => {
        setFreshReview({
          created_at: new Date().toISOString(),
          model: ai.data?.model ?? 'AI',
          summary: result.summary,
          skipped: result.skipped,
          proposals_created: result.created.length,
        });
        setFreshChanges({ request: null, text: result.summary, items: result.created });
        const count = result.created.length;
        toast.success(
          count === 0
            ? 'The AI suggested no changes'
            : `${count} AI ${count === 1 ? 'suggestion' : 'suggestions'} added for your approval`,
        );
      },
      onError: (error) => {
        setFailure({
          created_at: new Date().toISOString(),
          model: ai.data?.model ?? 'AI',
          request: null,
          text: errorMessage(error),
          skipped: [],
          created: 0,
          failed: true,
        });
        toast.error(errorMessage(error));
      },
    });
  }

  // Enter sends, as in a chat; Shift+Enter starts a new line.
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  return (
    <section aria-labelledby="ai-heading" className="flex h-full min-h-0 flex-col">
      {/* The page's own title already says "AdNest AI"; this one is for screen readers. */}
      <h2 id="ai-heading" className="sr-only">
        Conversation
      </h2>

      <div ref={thread} className="min-h-0 flex-1 overflow-y-auto">
        <div className={`${COLUMN} flex min-h-full flex-col py-4`}>
          {entries.length === 0 && !busy ? (
            <div className="m-auto w-full space-y-5 py-6 text-center">
              <span className="mx-auto flex size-12 items-center justify-center rounded-full border bg-card">
                <BrandLogo className="icon size-7" />
              </span>
              <div className="space-y-2">
                <p className="text-xl font-semibold tracking-tight">What can I help with?</p>
                <p className="mx-auto max-w-xl text-sm text-pretty text-muted-foreground">
                  Ask a question, ask for a change, or have every campaign reviewed. AdNest AI can
                  suggest budget and bid changes (up to 20% either way), pausing or resuming a
                  campaign or keyword, and new or negative keywords, and it can build a whole new
                  campaign. It can reject waiting changes when you tell it to; approving is always
                  yours.
                </p>
              </div>
              <ul className="grid gap-2 text-left text-sm sm:grid-cols-2">
                {STARTERS.map((starter) => (
                  <li key={starter}>
                    <button
                      type="button"
                      disabled={aiOff}
                      onClick={() => setMessage(starter)}
                      className="h-full w-full rounded-2xl border bg-card px-4 py-3 text-left transition-colors hover:bg-foreground/5 disabled:opacity-50"
                    >
                      {starter}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div role="log" aria-label="Conversation with AdNest AI">
              <ul className="space-y-8">
                {entries.map((entry) => (
                  <Exchange
                    key={`${entry.created_at}-${entry.request ?? 'review'}`}
                    entry={entry}
                  />
                ))}
              </ul>
            </div>
          )}
          {busy ? (
            <div className="mt-8 flex items-center gap-3 text-sm text-muted-foreground">
              <AiMark />
              <p aria-live="polite">
                {generatePlan.isPending
                  ? 'Building your campaign plan…'
                  : suggest.isPending
                    ? 'Reviewing your campaigns…'
                    : 'Thinking…'}{' '}
                {elapsed}s.{' '}
                {ai.data?.local
                  ? 'A local model can take a minute or two. You can leave this page.'
                  : 'This usually takes under a minute.'}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className={`${COLUMN} space-y-2 pt-2`}
      >
        <div className="flex flex-wrap gap-2">
          {/* Has the AI review every campaign. */}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-full"
            disabled={busy || aiOff}
            onClick={reviewAll}
          >
            {suggest.isPending ? `Reviewing your campaigns… ${elapsed}s` : 'Review all campaigns'}
          </Button>
          {/* Where what the AI proposes waits for a decision. */}
          {waitingCount > 0 ? (
            <Button asChild size="sm" variant="outline" className="rounded-full">
              <Link to={PLANS_PATH}>Approve changes ({waitingCount} waiting)</Link>
            </Button>
          ) : null}
        </div>
        <div className="flex items-end gap-2 rounded-3xl border bg-card p-2 pl-4 shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <label htmlFor="ai-request" className="sr-only">
            Your request
          </label>
          <textarea
            id="ai-request"
            rows={1}
            maxLength={MAX_AI_REQUEST_LENGTH}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={onKeyDown}
            disabled={aiOff}
            placeholder="Ask about your campaigns…"
            className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Send"
            className="shrink-0 rounded-full"
            disabled={busy || aiOff || !message.trim()}
          >
            <ArrowUpIcon aria-hidden />
          </Button>
        </div>
        <p className="text-center text-xs text-pretty text-muted-foreground">
          <span>
            {aiOff
              ? 'AI suggestions are not set up on this server.'
              : ai.data?.model
                ? `Uses ${ai.data.model}${ai.data.local ? ', running locally' : ''}. Nothing changes until you approve.`
                : 'Nothing changes until you approve.'}
          </span>{' '}
          Name a waiting change by its number on the{' '}
          <Link to={PLANS_PATH} className="underline">
            Campaigns page
          </Link>
          : “reject 2”.
        </p>
        <UsageNote limit="maxAIUsage" label="AI requests" className="text-center text-xs" />
      </form>
    </section>
  );
}

/**
 * The AI, as a chat (the Assistant page). Owners only: it proposes changes to the
 * approval queue, and only owners decide those. Renders nothing for anyone else.
 */
export function AiAssistant() {
  const { user } = useCurrentUser();
  return user.org_role === 'owner' ? <Assistant /> : null;
}
