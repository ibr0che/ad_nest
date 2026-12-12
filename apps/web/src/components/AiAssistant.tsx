import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpIcon } from '@/components/icons';
import { BrandLogo } from '@/components/BrandName';
import { AiMark, Answer, Asked } from '@/components/ChatParts';
import {
  LandingExchange,
  savedLandingEntries,
  type LandingEntry,
} from '@/components/LandingPageChat';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  AI_SAVED_CHATS_REMEMBERED,
  asksForLandingPage,
  asksForNewCampaign,
  CAMPAIGN_PLAN_BRIEF_MAX,
  LANDING_PAGE_NOTE_MAX,
  MAX_AI_REQUEST_LENGTH,
  type AiExchange,
  type AiReview,
  type AiSkippedSuggestion,
  type ApprovalRequest,
  type CampaignPlan,
  type Product,
  productsNamedIn,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { NotAvailableNote } from '@/components/NotAvailableNote';
import { DiscardPlanButton } from '@/components/DiscardPlanButton';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  useAiConversation,
  useAiSuggestionStatus,
  useAskAi,
  useAutopilot,
  useCampaigns,
  useClearAiChat,
  useForgetAiChats,
  useSaveAiChat,
  useCampaignPlans,
  useGenerateCampaignPlan,
  useGenerateLandingPages,
  useLandingPages,
  usePlanAllows,
  useProducts,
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

/** How a review of every campaign appears in the conversation. */
const REVIEW_ALL = 'Review all my campaigns';

/** Things to ask when the conversation is empty. Pressing one fills the box; nothing is sent. */
const STARTERS = [
  'Which campaigns need my attention?',
  'Pause the campaigns with no conversions this month',
  'Create a campaign for my best-selling product',
  'Make a landing page for one of my products',
];

/** True when `at` came after the chat was last cleared (always, when it never was). */
function afterClear(clearedAt: string | null, at: string): boolean {
  return clearedAt === null || Date.parse(at) > Date.parse(clearedAt);
}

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

/** "1 change applied by Autopilot, 2 changes added for approval"; empty when there are none. */
function changesSummary(changes: ApprovalRequest[]): string {
  const applied = changes.filter((change) => change.decided_mode === 'autopilot').length;
  const waiting = changes.length - applied;
  const counted = (count: number) => `${count} ${count === 1 ? 'change' : 'changes'}`;
  return [
    applied > 0 ? `${counted(applied)} applied by Autopilot` : '',
    waiting > 0 ? `${counted(waiting)} added for approval` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * The changes an answer proposed: how many, each one in plain words when known (an answer
 * received since the page opened), and where to decide them, or to see them once Autopilot
 * applied them all. After a reload only the number is known, not what became of them.
 */
function ProposedChanges({ count, changes }: { count: number; changes?: ApprovalRequest[] }) {
  const allApplied =
    !!changes?.length && changes.every((change) => change.decided_mode === 'autopilot');
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {changes
            ? changesSummary(changes)
            : `${count} ${count === 1 ? 'change' : 'changes'} proposed`}
        </p>
        <Button asChild size="sm" variant="outline">
          {allApplied ? (
            <Link to="/app/activity?view=approvals">See in Activity</Link>
          ) : (
            <Link to={PLANS_PATH}>Review in Campaigns</Link>
          )}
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
        <div className="space-y-3 rounded-xl border bg-card p-4">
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
                <NotAvailableNote compact>
                  Create the plan in Google Ads, paused, after your approval.
                </NotAvailableNote>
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
        <div className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/10 p-4">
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
  const approvalNote = useAutopilot().data?.active
    ? 'Autopilot can apply changes within your limits; everything else waits for you.'
    : 'Nothing changes until you approve.';
  const suggest = useSuggestApprovals();
  const ask = useAskAi();
  const generatePlan = useGenerateCampaignPlan();
  const generateLanding = useGenerateLandingPages();
  const landingPages = useLandingPages();
  const products = useProducts({ limit: 100, offset: 0 });
  const canBuildPages = usePlanAllows('LANDING_PAGE_BUILDER');
  // Their names tell a request for a new campaign from one about a campaign that exists.
  const campaigns = useCampaigns({ limit: 100, offset: 0 });
  const conversation = useAiConversation(true);
  const saveChat = useSaveAiChat();
  const clearChat = useClearAiChat();
  const forgetChats = useForgetAiChats();
  /** Which confirmation is open: clearing the chat, or deleting the saved chats. */
  const [confirming, setConfirming] = useState<'clear' | 'forget' | null>(null);
  // The waiting changes in the order the page numbers them, sent with each request so that
  // "reject 2" means the second one on screen.
  const waiting = useWaitingApprovals();
  const waitingCount = waiting.data?.total ?? 0;
  const [message, setMessage] = useState('');
  /**
   * What the owner just sent, shown in the conversation at once while the answer is on its
   * way, so the chat never looks stuck on what was typed. Null when nothing is waiting.
   */
  const [pending, setPending] = useState<string | null>(null);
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
  /**
   * Landing-page requests made in this visit. Pages written before it come from the saved list
   * (`landingPages`), each shown once.
   */
  const [landingEntries, setLandingEntries] = useState<LandingEntry[]>([]);
  const thread = useRef<HTMLDivElement>(null);

  // Only a definite "no" disables the controls; while unknown, pressing gives the real reason.
  const aiOff = ai.data?.enabled === false;
  // One call to the model at a time: a local model cannot do two at once.
  const busy =
    suggest.isPending || ask.isPending || generatePlan.isPending || generateLanding.isPending;
  const elapsed = useElapsedSeconds(busy);

  // What was just received is shown until the saved list contains it. If saving failed it
  // is not there, so the fresh copy stays visible beside the older saved ones.
  // Nothing from before the chat was last saved or cleared is shown (the API leaves those
  // runs out too; landing pages are filtered here).
  const clearedAt = conversation.data?.cleared_at ?? null;
  const savedChats = conversation.data?.saved_chats ?? 0;
  const lastSaved = ai.data?.last_review ?? null;
  const latestReview =
    freshReview && lastSaved?.summary !== freshReview.summary ? freshReview : lastSaved;
  const review =
    latestReview && afterClear(clearedAt, latestReview.created_at) ? latestReview : null;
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
  const shownPages = new Set(landingEntries.flatMap((entry) => entry.drafts.map((d) => d.id)));
  const entries: Array<AiEntry | LandingEntry> = [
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
    ...savedLandingEntries(
      (landingPages.data?.data ?? []).filter((draft) => afterClear(clearedAt, draft.created_at)),
      shownPages,
    ),
    ...landingEntries,
    ...(failure ? [failure] : []),
  ]
    .map((entry) =>
      !('kind' in entry) &&
      freshChanges &&
      entry.request === freshChanges.request &&
      entry.text === freshChanges.text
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

  // What "Save context" keeps: the AI's answers and reviews. Plans and landing pages shown
  // in the chat are kept on their own pages, not in the saved chat.
  const hasAnswers = exchanges.length > 0 || review !== null;
  const chatBusy = saveChat.isPending || clearChat.isPending || forgetChats.isPending;

  /** Empties what this page holds of the conversation; the saved list is refetched. */
  function resetChat() {
    setFreshReview(null);
    setFreshExchange(null);
    setFreshChanges(null);
    setFailure(null);
    setPlanEntries([]);
    setLandingEntries([]);
  }

  /** "Save context": the AI keeps this conversation for later requests; the chat is cleared. */
  function saveAndClear() {
    saveChat.mutate(undefined, {
      onSuccess: (result) => {
        resetChat();
        toast.success(
          `Saved ${result.saved_exchanges} ${result.saved_exchanges === 1 ? 'message' : 'messages'} for AdNest AI to remember. The chat is clear.`,
        );
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  /** Builds a campaign plan from the owner's words and shows it in the conversation. */
  function buildPlan(text: string) {
    setPending(text);
    setMessage('');
    generatePlan.mutate(
      { brief: text.slice(0, CAMPAIGN_PLAN_BRIEF_MAX) },
      {
        onSuccess: (plan) => {
          setPending(null);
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
          toast.success(
            plan.status === 'proposed'
              ? 'Campaign plan built and sent for your approval'
              : 'Campaign plan ready to review',
          );
        },
        onError: (error) => {
          setPending(null);
          restore(text);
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

  /** Puts words that got no answer back in the box to send again, unless something new is there. */
  function restore(text: string) {
    setMessage((current) => (current.trim() ? current : text));
  }

  function updateLanding(key: string, patch: Partial<LandingEntry>) {
    setLandingEntries((list) =>
      list.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  }

  /** Has AdNest's landing-page writer write page ideas for one product. */
  function writeLanding(key: string, request: string, product: Product) {
    updateLanding(key, { state: 'writing', product_title: product.title, error: undefined });
    generateLanding.mutate(
      { product_id: product.id, note: request.slice(0, LANDING_PAGE_NOTE_MAX) },
      {
        onSuccess: (result) => {
          updateLanding(key, {
            state: 'written',
            drafts: result.drafts,
            refused: result.refused,
            model: result.drafts[0]?.model,
          });
          toast.success(
            result.drafts.length === 0
              ? 'No page passed AdNest’s checks this time'
              : `${result.drafts.length} landing page idea${result.drafts.length === 1 ? '' : 's'} written`,
          );
        },
        onError: (error) => {
          updateLanding(key, { state: 'failed', error: errorMessage(error) });
          toast.error(errorMessage(error));
        },
      },
    );
  }

  /**
   * A request for landing pages: written for the product the words name, or, when they name
   * none or several, for the one the owner then chooses. The chat model is not asked.
   */
  function startLanding(text: string) {
    const key = `landing-${Date.now()}`;
    const named = productsNamedIn(text, products.data?.data ?? []);
    const entry: LandingEntry = {
      kind: 'landing',
      key,
      created_at: new Date().toISOString(),
      request: text,
      state: canBuildPages === false ? 'unavailable' : 'choose',
      choices: named.length > 1 ? named : undefined,
      drafts: [],
      refused: [],
    };
    setLandingEntries((list) => [...list, entry]);
    setMessage('');
    if (canBuildPages !== false && named.length === 1) writeLanding(key, text, named[0]!);
  }

  function send() {
    const text = message.trim();
    if (!text || busy || aiOff) return;
    setFailure(null);
    // Landing pages are written by AdNest's landing-page writer, not the chat model.
    if (asksForLandingPage(text)) {
      startLanding(text);
      return;
    }
    // The chat cannot create a campaign; the campaign planner writes all of it (ad groups,
    // keywords, ads), so a request for one, or for ad groups or ads for something new, goes
    // there. The API checks and meters it as usual.
    const names = campaigns.data?.data.map((campaign) => campaign.name) ?? [];
    if (asksForNewCampaign(text, names)) {
      buildPlan(text);
      return;
    }
    const listed = waiting.data?.data.map((request) => request.id);
    setPending(text);
    setMessage('');
    ask.mutate(
      { message: text, waiting: listed && listed.length > 0 ? listed : undefined },
      {
        onSuccess: (result) => {
          setPending(null);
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
          const rejected = result.rejected.length;
          const parts = [
            rejected > 0 ? `${rejected} ${rejected === 1 ? 'change' : 'changes'} rejected` : '',
            changesSummary(result.created),
          ].filter(Boolean);
          toast.success(parts.length > 0 ? parts.join(', ') : 'The AI answered');
        },
        onError: (error) => {
          setPending(null);
          restore(text);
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
    setPending(REVIEW_ALL);
    suggest.mutate(undefined, {
      onSuccess: (result) => {
        setPending(null);
        setFreshReview({
          created_at: new Date().toISOString(),
          model: ai.data?.model ?? 'AI',
          summary: result.summary,
          skipped: result.skipped,
          proposals_created: result.created.length,
        });
        setFreshChanges({ request: null, text: result.summary, items: result.created });
        toast.success(changesSummary(result.created) || 'The AI suggested no changes');
      },
      onError: (error) => {
        setPending(null);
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
              <span className="mx-auto flex size-16 items-center justify-center rounded-xl bg-accent">
                <BrandLogo className="size-10 text-brand" />
              </span>
              <div className="space-y-2">
                <p className="font-heading text-2xl font-bold">What can I help with?</p>
                <p className="mx-auto max-w-xl text-sm text-pretty text-muted-foreground">
                  Ask a question, ask for a change, or have every campaign reviewed. AdNest AI can
                  suggest budget and bid changes (up to 20% either way), pausing or resuming a
                  campaign or keyword, and new or negative keywords. It can build a whole new
                  campaign, and write landing page ideas for a product to preview in a temporary
                  sandbox. It can reject waiting changes when you tell it to; approving is always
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
                      className="h-full w-full rounded-xl border bg-card px-4 py-3 text-left font-medium transition-colors hover:border-brand hover:bg-muted disabled:opacity-50"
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
                {entries.map((entry) =>
                  'kind' in entry ? (
                    <LandingExchange
                      key={entry.key}
                      entry={entry}
                      canPreview={landingPages.data?.sandbox_preview === true}
                      writing={generateLanding.isPending}
                      onWrite={(product) =>
                        writeLanding(entry.key, entry.request ?? product.title, product)
                      }
                    />
                  ) : (
                    <Exchange
                      key={`${entry.created_at}-${entry.request ?? 'review'}`}
                      entry={entry}
                    />
                  ),
                )}
              </ul>
            </div>
          )}
          {busy ? (
            <div className="mt-8 space-y-4">
              {/* What was just sent, until its answer takes its place. Landing pages show
                  their own request in their entry. */}
              {pending && !generateLanding.isPending ? <Asked>{pending}</Asked> : null}
              <div className="flex items-center gap-3 text-sm text-muted-foreground">
                <AiMark />
                <p aria-live="polite">
                  {generateLanding.isPending
                    ? 'Writing your landing pages…'
                    : generatePlan.isPending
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

            disabled={busy || aiOff}
            onClick={reviewAll}
          >
            {suggest.isPending ? `Reviewing your campaigns… ${elapsed}s` : 'Review all campaigns'}
          </Button>
          {/* Keeps the conversation for the AI to remember, then clears the chat. */}
          <Button
            type="button"
            size="sm"
            variant="outline"

            disabled={busy || chatBusy || !hasAnswers}
            onClick={saveAndClear}
            title="Saves this conversation so AdNest AI remembers it in later chats, then clears the chat"
          >
            {saveChat.isPending ? 'Saving…' : 'Save context'}
          </Button>
          {/* Empties the chat without saving it. */}
          <Button
            type="button"
            size="sm"
            variant="outline"

            disabled={busy || chatBusy || entries.length === 0}
            onClick={() => setConfirming('clear')}
          >
            Clear chat
          </Button>
          {/* Where what the AI proposes waits for a decision. */}
          {waitingCount > 0 ? (
            <Button asChild size="sm" variant="outline">
              <Link to={PLANS_PATH}>Approve changes ({waitingCount} waiting)</Link>
            </Button>
          ) : null}
        </div>
        <div className="flex items-end gap-2 rounded-xl border border-input bg-card p-2 pl-4 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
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
            placeholder="Ask about your campaigns, or for a landing page…"
            className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Send"
            className="shrink-0"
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
                ? `Uses ${ai.data.model}${ai.data.local ? ', running locally' : ''}. ${approvalNote}`
                : approvalNote}
          </span>{' '}
          Name a waiting change by its number on the{' '}
          <Link to={PLANS_PATH} className="underline">
            Campaigns page
          </Link>
          : “reject 2”.
        </p>
        {savedChats > 0 ? (
          <p className="text-center text-xs text-muted-foreground">
            AdNest AI remembers{' '}
            {savedChats > AI_SAVED_CHATS_REMEMBERED
              ? `your newest ${AI_SAVED_CHATS_REMEMBERED} of ${savedChats} saved chats`
              : `${savedChats} saved ${savedChats === 1 ? 'chat' : 'chats'}`}
            .{' '}
            <button
              type="button"
              className="font-medium underline disabled:opacity-50"
              disabled={chatBusy}
              onClick={() => setConfirming('forget')}
            >
              Forget {savedChats === 1 ? 'it' : 'them'}
            </button>
          </p>
        ) : null}
      </form>

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => (open ? undefined : setConfirming(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming === 'forget' ? 'Forget the saved chats?' : 'Clear the chat?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === 'forget'
                ? 'Every saved chat is deleted, and AdNest AI no longer remembers them. This cannot be undone.'
                : 'The chat is emptied for every owner, and AdNest AI will not remember it. To keep it for the AI, use Save context instead. Changes waiting for approval, plans and landing pages are not affected.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={chatBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="reject"
              disabled={chatBusy}
              onClick={(event) => {
                event.preventDefault();
                if (confirming === 'forget') {
                  forgetChats.mutate(undefined, {
                    onSuccess: () => {
                      setConfirming(null);
                      toast.success('AdNest AI no longer remembers your saved chats');
                    },
                    onError: (error) => toast.error(errorMessage(error)),
                  });
                } else {
                  clearChat.mutate(undefined, {
                    onSuccess: () => {
                      setConfirming(null);
                      resetChat();
                      toast.success('Chat cleared');
                    },
                    onError: (error) => toast.error(errorMessage(error)),
                  });
                }
              }}
            >
              {confirming === 'forget'
                ? forgetChats.isPending
                  ? 'Forgetting…'
                  : 'Forget saved chats'
                : clearChat.isPending
                  ? 'Clearing…'
                  : 'Clear chat'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
