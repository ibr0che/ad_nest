import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { UsageNote } from '@/components/UsageNote';
import { ArrowUpIcon, SparklesIcon } from '@/components/icons';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  MAX_AI_REQUEST_LENGTH,
  type AiExchange,
  type AiReview,
  type AiSkippedSuggestion,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import {
  useAiConversation,
  useAiSuggestionStatus,
  useAskAi,
  useSuggestApprovals,
  useWaitingApprovals,
} from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';

/** Things to ask when the conversation is empty. Pressing one fills the box; nothing is sent. */
const STARTERS = [
  'Which campaigns need my attention?',
  'Why is my most expensive campaign expensive?',
  'Pause the campaigns with no conversions this month',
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
};

/** A request that got no answer: shown in the conversation, not only as a passing notice. */
function FailedExchange({ entry }: { entry: AiEntry }) {
  return (
    <li className="space-y-2">
      <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm text-primary-foreground">
        {entry.request ?? 'Review all my campaigns'}
      </p>
      <div className="w-fit max-w-[94%] space-y-2 rounded-2xl rounded-bl-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
        <p className="font-medium text-destructive">The AI could not answer this.</p>
        <p className="whitespace-pre-line">{entry.text}</p>
        <p className="text-xs text-muted-foreground">
          Nothing was changed. {formatDateTime(entry.created_at)}
        </p>
      </div>
    </li>
  );
}

function Exchange({ entry }: { entry: AiEntry }) {
  if (entry.failed) return <FailedExchange entry={entry} />;
  return (
    <li className="space-y-2">
      <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm text-primary-foreground">
        {entry.request ?? 'Review all my campaigns'}
      </p>
      <div className="w-fit max-w-[94%] space-y-2 rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm">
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
        <p className="text-xs text-muted-foreground">
          {entry.created === 0 ? (
            'No changes proposed.'
          ) : (
            <Link to="/app/approvals" className="font-medium text-foreground underline">
              {entry.created} {entry.created === 1 ? 'change' : 'changes'} added for approval.
            </Link>
          )}{' '}
          {formatDateTime(entry.created_at)} · {entry.model}
        </p>
      </div>
    </li>
  );
}

function Assistant() {
  const ai = useAiSuggestionStatus();
  const suggest = useSuggestApprovals();
  const ask = useAskAi();
  const conversation = useAiConversation(true);
  // The waiting changes in the order the page numbers them, sent with each request so that
  // "reject 2" means the second one on screen.
  const waiting = useWaitingApprovals();
  const [message, setMessage] = useState('');
  /** What was just received, shown until the saved copy of it has been fetched. */
  const [freshReview, setFreshReview] = useState<AiReview | null>(null);
  const [freshExchange, setFreshExchange] = useState<AiExchange | null>(null);
  /** The last request or review that failed, and why. Kept until the next one is sent. */
  const [failure, setFailure] = useState<AiEntry | null>(null);
  const thread = useRef<HTMLDivElement>(null);

  // Only a definite "no" disables the controls; while unknown, pressing gives the real reason.
  const aiOff = ai.data?.enabled === false;
  // One call to the model at a time: a local model cannot do two at once.
  const busy = suggest.isPending || ask.isPending;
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
    ...(failure ? [failure] : []),
  ].sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Keep the newest message in view, including when older ones arrive after it.
  const newest = entries.at(-1)?.created_at;
  const count = entries.length;
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [newest, count, busy]);

  function send() {
    const text = message.trim();
    if (!text || busy || aiOff) return;
    const listed = waiting.data?.data.map((request) => request.id);
    setFailure(null);
    ask.mutate(
      { message: text, waiting: listed && listed.length > 0 ? listed : undefined },
      {
        onSuccess: (result) => {
          setFreshExchange({
            created_at: new Date().toISOString(),
            model: ai.data?.model ?? 'AI',
            request: text,
            answer: result.answer,
            skipped: result.skipped,
            proposals_created: result.created.length,
          });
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
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary">
          <SparklesIcon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 id="ai-heading" className="text-sm leading-tight font-semibold">
            AdNest AI
          </h2>
          <p className="text-xs text-pretty text-muted-foreground" aria-live="polite">
            {aiOff
              ? 'AI suggestions are not set up on this server.'
              : busy
                ? ai.data?.local
                  ? 'A local model can take a minute or two. You can leave this page.'
                  : 'This usually takes under a minute.'
                : ai.data?.model
                  ? `Uses ${ai.data.model}${ai.data.local ? ', running locally' : ''}. Nothing changes until you approve.`
                  : 'Nothing changes until you approve.'}
          </p>
        </div>
      </div>

      <div ref={thread} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {entries.length === 0 ? (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              Ask a question, ask for a change, or have every campaign reviewed. The AI can suggest
              a daily budget or a keyword bid (up to 20% either way), pausing or resuming a campaign
              or a keyword, and new or negative keywords. It can also reject waiting changes when
              you tell it to; approving is always yours.
            </p>
            <ul className="space-y-2">
              {STARTERS.map((starter) => (
                <li key={starter}>
                  <button
                    type="button"
                    disabled={aiOff}
                    onClick={() => setMessage(starter)}
                    className="w-full rounded-xl border px-3 py-2 text-left transition-colors hover:bg-foreground/5 disabled:opacity-50"
                  >
                    {starter}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div role="log" aria-label="Conversation with AdNest AI">
            <ul className="space-y-4">
              {entries.map((entry) => (
                <Exchange key={`${entry.created_at}-${entry.request ?? 'review'}`} entry={entry} />
              ))}
            </ul>
          </div>
        )}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="space-y-2 border-t px-4 py-3"
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full rounded-full"
          disabled={busy || aiOff}
          onClick={reviewAll}
        >
          {suggest.isPending
            ? `Reviewing your campaigns… ${elapsed}s`
            : review
              ? 'Review again with AI'
              : 'Get AI suggestions'}
        </Button>
        <div className="flex items-end gap-2 rounded-2xl border bg-background p-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <label htmlFor="ai-request" className="sr-only">
            Your request
          </label>
          <textarea
            id="ai-request"
            rows={2}
            maxLength={MAX_AI_REQUEST_LENGTH}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={onKeyDown}
            disabled={aiOff}
            placeholder="Ask about your campaigns…"
            className="min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button
            type="submit"
            size="sm"
            className="shrink-0 rounded-full"
            disabled={busy || aiOff || !message.trim()}
          >
            {ask.isPending ? (
              `Thinking… ${elapsed}s`
            ) : (
              <>
                <ArrowUpIcon aria-hidden />
                Send
              </>
            )}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Works from this month’s totals. Each request is read on its own. Waiting changes can be
          named by number: “reject 2”, “reject all”, “which should I approve?”
        </p>
        <UsageNote limit="maxAIUsage" label="AI requests" className="text-xs" />
      </form>
    </section>
  );
}

/**
 * The AI, as a chat that sits beside every page. Owners only: it proposes changes to the
 * approval queue, and only owners decide those. Renders nothing for anyone else.
 */
export function AiAssistant() {
  const { user } = useCurrentUser();
  return user.org_role === 'owner' ? <Assistant /> : null;
}
