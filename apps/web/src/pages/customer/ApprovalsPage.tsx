import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import {
  MAX_AI_REQUEST_LENGTH,
  type AiExchange,
  type AiReview,
  type ApprovalRequest,
} from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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

export function ApprovalsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const [offset, setOffset] = useState(0);
  const pending = useApprovals({ state: 'pending', limit: PENDING_LIMIT, offset: 0 });
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  const decide = useDecideApproval();
  const suggest = useSuggestApprovals();
  const ai = useAiSuggestionStatus();
  // Only a definite "no" disables the button; while unknown, pressing it gives the real reason.
  const aiOff = ai.data?.enabled === false;
  /** The review just received, until the saved copy of it has been fetched. */
  const [fresh, setFresh] = useState<AiReview | null>(null);
  const review = ai.data?.last_review ?? fresh;
  const ask = useAskAi();
  const conversation = useAiConversation(isOwner);
  const [message, setMessage] = useState('');
  /** The exchange just received, shown until the saved conversation has been fetched. */
  const [freshExchange, setFreshExchange] = useState<AiExchange | null>(null);
  const saved = conversation.data?.data ?? [];
  const exchanges = saved.length > 0 ? saved : freshExchange ? [freshExchange] : [];
  // One call to the model at a time: a local model cannot do two at once.
  const aiBusy = suggest.isPending || ask.isPending;
  const elapsed = useElapsedSeconds(aiBusy);

  function sendRequest(event: FormEvent) {
    event.preventDefault();
    const text = message.trim();
    if (!text || aiBusy) return;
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

  function requestSuggestions() {
    suggest.mutate(undefined, {
      onSuccess: (result) => {
        setFresh({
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

  function decideRequest(request: ApprovalRequest, decision: 'approve' | 'reject') {
    decide.mutate(
      { id: request.id, input: { decision } },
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

      {isOwner ? (
        <section aria-labelledby="ask-heading" className="mb-8 rounded-lg border p-4">
          <h2 id="ask-heading" className="text-lg font-medium">
            Ask the AI
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Ask a question about your campaigns, or ask for a change: a daily budget (up to 20%
            either way), a pause or a resume. Changes are added below and nothing happens until you
            approve.
          </p>
          <form onSubmit={sendRequest} className="space-y-2">
            <label htmlFor="ai-request" className="sr-only">
              Your request
            </label>
            <textarea
              id="ai-request"
              rows={2}
              maxLength={MAX_AI_REQUEST_LENGTH}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              disabled={aiOff}
              placeholder="For example: lower the Summer sale budget by 10%"
              className="w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm" disabled={aiBusy || aiOff || !message.trim()}>
                {ask.isPending ? `Thinking… ${elapsed}s` : 'Send'}
              </Button>
              <p className="text-xs text-muted-foreground">
                {aiOff
                  ? 'Not available: this server has no AI model.'
                  : ask.isPending && ai.data?.local
                    ? 'A local model can take a minute or two.'
                    : 'Each request is read on its own; the AI does not see earlier messages.'}
              </p>
            </div>
          </form>
          {exchanges.length > 0 ? (
            <ul className="mt-4 space-y-3" aria-label="Recent requests to the AI">
              {exchanges.map((exchange, index) => (
                <li key={index} className="space-y-1 rounded-lg bg-muted/40 p-3 text-sm">
                  <p className="font-medium">
                    You asked: “{exchange.request}”
                    <span className="ml-2 font-normal text-muted-foreground">
                      {formatDateTime(exchange.created_at)} · {exchange.model}
                    </span>
                  </p>
                  {exchange.answer ? <p>{exchange.answer}</p> : null}
                  <p className="text-muted-foreground">
                    {exchange.proposals_created === 0
                      ? 'No changes proposed.'
                      : `${exchange.proposals_created} ${exchange.proposals_created === 1 ? 'change' : 'changes'} added for approval.`}
                  </p>
                  {exchange.skipped.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                      {exchange.skipped.map((item, skippedIndex) => (
                        <li key={skippedIndex}>
                          Left out: {item.campaign_name ?? 'Unknown campaign'}, {item.why}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="pending-heading" className="mb-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="pending-heading" className="text-lg font-medium">
            Waiting for a decision
          </h2>
          {isOwner ? (
            <div className="flex flex-col items-end gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={aiBusy || aiOff}
                onClick={requestSuggestions}
              >
                {suggest.isPending
                  ? `Reviewing your campaigns… ${elapsed}s`
                  : review
                    ? 'Review again with AI'
                    : 'Get AI suggestions'}
              </Button>
              <p className="text-xs text-muted-foreground">
                {aiOff
                  ? 'AI suggestions are not set up on this server.'
                  : suggest.isPending
                    ? ai.data?.local
                      ? 'A local model can take a minute or two. You can leave this page.'
                      : 'This usually takes under a minute.'
                    : ai.data?.model
                      ? `Uses ${ai.data.model}${ai.data.local ? ', running locally' : ''}. Nothing changes until you approve.`
                      : 'Nothing changes until you approve.'}
              </p>
            </div>
          ) : null}
        </div>
        {review ? (
          <div className="mb-4 space-y-2 rounded-lg border bg-muted/40 p-4 text-sm" role="status">
            <p className="font-medium">
              Last AI review
              <span className="ml-2 font-normal text-muted-foreground">
                {formatDateTime(review.created_at)} · {review.model} ·{' '}
                {review.proposals_created === 0
                  ? 'no changes suggested'
                  : `${review.proposals_created} ${review.proposals_created === 1 ? 'suggestion' : 'suggestions'} added`}
              </span>
            </p>
            {review.summary ? <p>{review.summary}</p> : null}
            {review.skipped.length > 0 ? (
              <>
                <p className="text-muted-foreground">
                  Left out because they did not pass AdNest’s checks:
                </p>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {review.skipped.map((item, index) => (
                    <li key={index}>
                      {item.campaign_name ?? 'Unknown campaign'}: {item.why}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <p className="text-muted-foreground">
              The AI works from this month’s totals only, not profit or day-by-day trends. The
              figures shown with each suggestion are calculated by AdNest, not by the AI.
            </p>
          </div>
        ) : null}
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
                  <li
                    key={request.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium">
                        {describeApproval(request)}
                        {request.source === 'ai' ? (
                          <Badge variant="secondary" className="ml-2 align-middle">
                            AI suggestion
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {request.campaign_name} ·{' '}
                        {request.source === 'ai'
                          ? 'suggested by AdNest AI'
                          : `proposed by ${nameOf(request.requested_by)}`}{' '}
                        · {formatDateTime(request.created_at)}
                      </p>
                      {request.note ? (
                        <p className="text-sm">
                          {request.source === 'ai' ? 'You asked: ' : ''}“{request.note}”
                        </p>
                      ) : null}
                      {request.reason ? <p className="text-sm">{request.reason}</p> : null}
                      {request.evidence && request.evidence.length > 0 ? (
                        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                          {request.evidence.map((item, index) => (
                            <div key={index} className="flex gap-1.5">
                              <dt className="text-muted-foreground">{item.label}:</dt>
                              <dd className="tabular-nums">{item.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                    </div>
                    {isOwner ? (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={decide.isPending}
                          aria-label={`Approve: ${describeApproval(request)} (${request.campaign_name})`}
                          onClick={() => decideRequest(request, 'approve')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={decide.isPending}
                          aria-label={`Reject: ${describeApproval(request)} (${request.campaign_name})`}
                          onClick={() => decideRequest(request, 'reject')}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <Badge variant="secondary">Waiting for an owner</Badge>
                    )}
                  </li>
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
                      <TableHead>Decision</TableHead>
                      <TableHead>By</TableHead>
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
                          <Badge variant={request.status === 'approved' ? 'default' : 'secondary'}>
                            {request.status === 'approved' ? 'Approved' : 'Rejected'}
                          </Badge>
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
