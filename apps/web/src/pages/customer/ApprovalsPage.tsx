import { useEffect, useState, type KeyboardEvent } from 'react';
import { CircleCheckIcon, ClockIcon, ListChecksIcon } from 'lucide-react';
import { toast } from 'sonner';
import {
  MAX_AI_REQUEST_LENGTH,
  type AiExchange,
  type AiReview,
  type AiSkippedSuggestion,
  type ApprovalRequest,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { Metric } from '@/components/glass/Metric';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useAiConversation,
  useAiSuggestionStatus,
  useApprovals,
  useAskAi,
  useDecideApproval,
  useMemberNames,
  useSuggestApprovals,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { errorMessage, formatDateTime } from '@/lib/format';

/** The most waiting requests shown at once; deciding some brings the next ones in. */
const PENDING_LIMIT = 100;
/** The longest note the API accepts with a decision. */
const MAX_NOTE_LENGTH = 500;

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
};

function AiEntryView({ entry }: { entry: AiEntry }) {
  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-medium">
        {entry.request === null ? 'Review of all campaigns' : `You asked: “${entry.request}”`}
      </p>
      {entry.text ? <p className="whitespace-pre-line">{entry.text}</p> : null}
      {entry.skipped.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          {entry.skipped.map((item, index) => (
            <li key={index}>
              Left out: {item.campaign_name ?? 'Unknown campaign'}, {item.why}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {entry.created === 0
          ? 'No changes proposed.'
          : `${entry.created} ${entry.created === 1 ? 'change' : 'changes'} added for approval.`}{' '}
        {formatDateTime(entry.created_at)} · {entry.model}
      </p>
    </div>
  );
}

/** Owners only: type a request, or have every campaign reviewed, and read what the AI said. */
function AiPanel() {
  const ai = useAiSuggestionStatus();
  const suggest = useSuggestApprovals();
  const ask = useAskAi();
  const conversation = useAiConversation(true);
  const [message, setMessage] = useState('');
  /** What was just received, shown until the saved copy of it has been fetched. */
  const [freshReview, setFreshReview] = useState<AiReview | null>(null);
  const [freshExchange, setFreshExchange] = useState<AiExchange | null>(null);

  // Only a definite "no" disables the controls; while unknown, pressing gives the real reason.
  const aiOff = ai.data?.enabled === false;
  // One call to the model at a time: a local model cannot do two at once.
  const busy = suggest.isPending || ask.isPending;
  const elapsed = useElapsedSeconds(busy);

  const review = ai.data?.last_review ?? freshReview;
  const saved = conversation.data?.data ?? [];
  const exchanges = saved.length > 0 ? saved : freshExchange ? [freshExchange] : [];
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
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const [latest, ...earlier] = entries;

  function send() {
    const text = message.trim();
    if (!text || busy || aiOff) return;
    ask.mutate(text, {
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
        toast.success(
          count === 0
            ? 'The AI answered'
            : `${count} ${count === 1 ? 'change' : 'changes'} added below for your approval`,
        );
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  }

  function reviewAll() {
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
            : `${count} AI ${count === 1 ? 'suggestion' : 'suggestions'} added below`,
        );
      },
      onError: (error) => toast.error(errorMessage(error)),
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
    <section aria-labelledby="ai-heading" className="mb-8 rounded-lg border p-4">
      <h2 id="ai-heading" className="text-lg font-medium">
        AdNest AI
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Ask a question, ask for a change, or have every campaign reviewed. The AI can suggest a
        daily budget (up to 20% either way), a pause or a resume.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="space-y-2"
      >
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
          placeholder="For example: lower the Summer sale budget by 10%"
          className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={busy || aiOff || !message.trim()}>
            {ask.isPending ? `Thinking… ${elapsed}s` : 'Send'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || aiOff}
            onClick={reviewAll}
          >
            {suggest.isPending
              ? `Reviewing your campaigns… ${elapsed}s`
              : review
                ? 'Review again with AI'
                : 'Get AI suggestions'}
          </Button>
          <p className="text-xs text-muted-foreground" aria-live="polite">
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
      </form>

      {latest ? (
        <div className="mt-4 space-y-3 border-t pt-4" role="status">
          <AiEntryView entry={latest} />
          {earlier.length > 0 ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Earlier answers ({earlier.length})
              </summary>
              <ul className="mt-3 space-y-4">
                {earlier.map((entry, index) => (
                  <li key={index} className="border-l-2 pl-3">
                    <AiEntryView entry={entry} />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="text-xs text-muted-foreground">
            The AI works from this month’s totals only, not profit or day-by-day trends, and each
            request is read on its own. The figures shown with a suggestion are calculated by
            AdNest, not by the AI.
          </p>
        </div>
      ) : null}
    </section>
  );
}

/** A change waiting for a decision, with the controls to decide it when `onDecide` is given. */
function PendingRequest({
  request,
  proposer,
  deciding,
  disabled,
  onDecide,
}: {
  request: ApprovalRequest;
  proposer: string;
  /** The decision being sent for this request right now, if any. */
  deciding: 'approve' | 'reject' | null;
  disabled: boolean;
  /** Absent for members, who cannot decide. */
  onDecide?: (decision: 'approve' | 'reject', note: string | undefined) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const isAi = request.source === 'ai';
  const title = describeApproval(request);
  const decide = (decision: 'approve' | 'reject') => onDecide?.(decision, note.trim() || undefined);

  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <p className="font-medium">
            {title}
            {isAi ? (
              <Badge variant="secondary" className="ml-2 align-middle">
                AI suggestion
              </Badge>
            ) : null}
          </p>
          <p className="text-sm text-muted-foreground">
            {request.campaign_name} · {isAi ? 'suggested by AdNest AI' : `proposed by ${proposer}`}{' '}
            · {formatDateTime(request.created_at)}
          </p>
        </div>
        {onDecide ? (
          <div className="flex shrink-0 gap-2">
            <Button
              size="sm"
              disabled={disabled}
              aria-label={`Approve: ${title} (${request.campaign_name})`}
              onClick={() => decide('approve')}
            >
              {deciding === 'approve' ? 'Approving…' : 'Approve'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              aria-label={`Reject: ${title} (${request.campaign_name})`}
              onClick={() => decide('reject')}
            >
              {deciding === 'reject' ? 'Rejecting…' : 'Reject'}
            </Button>
          </div>
        ) : (
          <Badge variant="secondary" className="shrink-0">
            Waiting for an owner
          </Badge>
        )}
      </div>

      {request.note ? (
        <p className="text-sm">
          {isAi ? 'You asked: ' : ''}“{request.note}”
        </p>
      ) : null}
      {request.reason ? <p className="text-sm">{request.reason}</p> : null}
      {request.evidence && request.evidence.length > 0 ? (
        <dl className="flex flex-wrap gap-2 text-sm">
          {request.evidence.map((item, index) => (
            <div key={index} className="flex gap-1.5 rounded-md bg-muted px-2 py-1">
              <dt className="text-muted-foreground">{item.label}:</dt>
              <dd className="tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {onDecide ? (
        noteOpen ? (
          <div className="space-y-1">
            <label htmlFor={`note-${request.id}`} className="text-sm text-muted-foreground">
              Note, saved with your decision
              {isAi ? '. The AI reads it before its next suggestions.' : ''}
            </label>
            <Input
              id={`note-${request.id}`}
              value={note}
              maxLength={MAX_NOTE_LENGTH}
              onChange={(event) => setNote(event.target.value)}
              placeholder="For example: not before the holiday sale ends"
            />
          </div>
        ) : (
          <button
            type="button"
            className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
            onClick={() => setNoteOpen(true)}
          >
            Add a note to your decision
          </button>
        )
      ) : null}
    </li>
  );
}

export function ApprovalsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const [offset, setOffset] = useState(0);
  const pending = useApprovals({ state: 'pending', limit: PENDING_LIMIT, offset: 0 });
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  const decide = useDecideApproval();

  function decideRequest(
    request: ApprovalRequest,
    decision: 'approve' | 'reject',
    note: string | undefined,
  ) {
    decide.mutate(
      { id: request.id, input: note ? { decision, note } : { decision } },
      {
        onSuccess: () =>
          toast.success(decision === 'approve' ? 'Approved and applied' : 'Rejected'),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Changes that need an owner's decision before they happen."
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Metric
          title="Waiting"
          icon={<ClockIcon className="size-4" />}
          value={pending.data?.total ?? 0}
          display={pending.data ? undefined : '—'}
          tone={pending.data && pending.data.total > 0 ? 'coral' : 'primary'}
        />
        <Metric
          title="Decided"
          icon={<ListChecksIcon className="size-4" />}
          value={decided.data?.total ?? 0}
          display={decided.data ? undefined : '—'}
        />
        <Metric
          title="You can decide"
          icon={<CircleCheckIcon className="size-4" />}
          display={isOwner ? 'Yes' : 'No'}
          tone="teal"
        />
      </div>

      {isOwner ? <AiPanel /> : null}

      <section aria-labelledby="pending-heading" className="mb-8">
        <h2 id="pending-heading" className="mb-3 text-lg font-medium">
          Waiting for a decision
        </h2>
        <DataState
          query={pending}
          loadingRows={2}
          isEmpty={(page) => page.data.length === 0}
          empty={{
            title: 'Nothing to approve',
            description:
              'Changes proposed from the Campaigns page, or suggested by the AI, wait here for a decision.',
          }}
        >
          {(page) => (
            <>
              {page.total > page.data.length ? (
                <p className="mb-3 text-sm text-muted-foreground">
                  Showing the {page.data.length} most recent of {page.total} waiting requests.
                  Decide some to see the rest.
                </p>
              ) : null}
              <ul className="space-y-3">
                {page.data.map((request) => (
                  <PendingRequest
                    key={request.id}
                    request={request}
                    proposer={nameOf(request.requested_by)}
                    disabled={decide.isPending}
                    deciding={
                      decide.isPending && decide.variables?.id === request.id
                        ? decide.variables.input.decision
                        : null
                    }
                    onDecide={
                      isOwner
                        ? (decision, note) => decideRequest(request, decision, note)
                        : undefined
                    }
                  />
                ))}
              </ul>
            </>
          )}
        </DataState>
        {isOwner ? null : (
          <p className="mt-3 text-sm text-muted-foreground">
            Only an owner of your organization can approve or reject changes.
          </p>
        )}
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-3 text-lg font-medium">
          History
        </h2>
        <DataState
          query={decided}
          loadingRows={2}
          isEmpty={(page) => page.data.length === 0}
          empty={{ title: 'No decisions yet' }}
        >
          {(page) => (
            <>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Decided</TableHead>
                      <TableHead>Campaign</TableHead>
                      <TableHead>Change</TableHead>
                      <TableHead>Proposed by</TableHead>
                      <TableHead>Decision</TableHead>
                      <TableHead>Decided by</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {request.decided_at ? formatDateTime(request.decided_at) : '—'}
                        </TableCell>
                        <TableCell className="font-medium">{request.campaign_name}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {describeApproval(request)}
                        </TableCell>
                        <TableCell>
                          {request.source === 'ai' ? 'AdNest AI' : nameOf(request.requested_by)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={request.status === 'approved' ? 'default' : 'secondary'}>
                            {request.status === 'approved' ? 'Approved' : 'Rejected'}
                          </Badge>
                          {request.decision_note ? (
                            <p className="mt-1 max-w-xs text-sm whitespace-normal text-muted-foreground">
                              “{request.decision_note}”
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell>{nameOf(request.decided_by)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination offset={offset} total={page.total} onChange={setOffset} />
            </>
          )}
        </DataState>
      </section>
    </>
  );
}
