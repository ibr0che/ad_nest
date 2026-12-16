import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { ApprovalListItem, DecisionFigures, DecisionOutcome } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { NotAvailableNote } from '@/components/NotAvailableNote';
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
  useApprovals,
  useDecideApproval,
  useDecisionQueue,
  useEntitlements,
  useMemberNames,
  useWaitingApprovals,
  type QueuedDecision,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { describeAttempt } from '@/lib/changeAttempts';
import { errorMessage, formatDate, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

/** The longest note the API accepts with a decision. */
const MAX_NOTE_LENGTH = 500;

const QUEUE_LABELS = {
  approve: { waiting: 'Queued', sending: 'Approving…', done: 'Approved' },
  reject: { waiting: 'Queued', sending: 'Rejecting…', done: 'Rejected' },
};

/** A change waiting for a decision, with the controls to decide it when `onDecide` is given. */
function PendingRequest({
  number,
  request,
  proposer,
  queued,
  selected,
  canApply,
  onDecide,
  onToggle,
  children,
}: {
  /** Its place in the waiting list, which the owner can name to the AI ("reject 2"). */
  number: number;
  request: ApprovalListItem;
  proposer: string;
  /** Its decision, if one was made here and the list has not refreshed since. */
  queued: QueuedDecision | undefined;
  /** Ticked for a bulk approval. */
  selected: boolean;
  /** Ticks it for a bulk approval; absent when it cannot be approved here. */
  onToggle?: () => void;
  /**
   * The organization may apply this kind of change (as the API reports). When it may not,
   * the recommendation still shows, with Reject, and the page shows one plain note.
   */
  canApply: boolean;
  /** Absent for members, who cannot decide. */
  onDecide?: (decision: 'approve' | 'reject', note: string | undefined) => void;
  /** More about what is being approved (a planned campaign's own controls), under the rest. */
  children?: ReactNode;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const isAi = request.source === 'ai';
  const isRule = request.source === 'rule';
  const title = describeApproval(request);
  const decide = (decision: 'approve' | 'reject') => onDecide?.(decision, note.trim() || undefined);
  // An approval whose change did not go through leaves the request waiting: say what happened.
  const lastAttempt = request.attempts[0];
  const attempt = lastAttempt ? describeAttempt(lastAttempt) : null;

  return (
    <li className="space-y-3 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        {onToggle ? (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`Select ${title} (${request.campaign_name})`}
            className="mt-1 size-4 shrink-0 accent-primary"
          />
        ) : null}
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <p className="font-medium">
            <span
              className="mr-2 inline-flex min-w-6 items-center justify-center rounded-md border bg-muted px-1.5 py-0.5 align-middle text-xs font-medium text-muted-foreground tabular-nums"
              aria-label={`Number ${number}`}
            >
              {number}
            </span>
            {title}
            {isAi || isRule ? (
              <Badge variant="secondary" className="ml-2 align-middle">
                {isAi ? 'AI suggestion' : 'AdNest rule'}
              </Badge>
            ) : null}
          </p>
          <p className="text-sm text-muted-foreground">
            {request.campaign_name}
            {request.proposed.keyword?.ad_group_name
              ? ` · ad group ${request.proposed.keyword.ad_group_name}`
              : ''}{' '}
            ·{' '}
            {isAi
              ? 'suggested by AdNest AI'
              : isRule
                ? 'suggested by AdNest’s stock and contribution rules'
                : `proposed by ${proposer}`}{' '}
            · {formatDateTime(request.created_at)}
          </p>
        </div>
        {onDecide ? (
          <div className="flex shrink-0 gap-2">
            {canApply ? (
              <Button
                size="sm"
                variant="approve"
                disabled={queued !== undefined}
                aria-label={`Approve: ${title} (${request.campaign_name})`}
                onClick={() => decide('approve')}
              >
                {queued?.decision === 'approve' ? QUEUE_LABELS.approve[queued.state] : 'Approve'}
              </Button>
            ) : (
              <span className="self-center text-xs text-muted-foreground">Recommendation only</span>
            )}
            <Button
              size="sm"
              variant="reject"
              disabled={queued !== undefined}
              aria-label={`Reject: ${title} (${request.campaign_name})`}
              onClick={() => decide('reject')}
            >
              {queued?.decision === 'reject' ? QUEUE_LABELS.reject[queued.state] : 'Reject'}
            </Button>
          </div>
        ) : (
          <Badge variant="secondary" className="shrink-0">
            Waiting for an owner
          </Badge>
        )}
      </div>

      {attempt && lastAttempt ? (
        <p
          className={cn(
            'rounded-md px-3 py-2 text-sm',
            attempt.tone === 'bad' ? 'bg-destructive/10 text-destructive' : 'bg-muted',
          )}
        >
          Approved {formatDateTime(lastAttempt.started_at)}. {attempt.text}.
          {attempt.tone === 'bad'
            ? ' Approving again is safe: AdNest checks Google Ads first.'
            : ''}
        </p>
      ) : null}
      {request.note ? (
        <p className="text-sm">
          {isAi ? 'You asked: ' : ''}“{request.note}”
        </p>
      ) : null}
      {request.reason ? <p className="text-sm">{request.reason}</p> : null}
      {request.ai_review ? <AiReviewNote value={request.ai_review} /> : null}
      {request.proposed.ad ? (
        <div className="space-y-1 rounded-md bg-muted px-3 py-2 text-sm">
          <p className="text-xs text-muted-foreground">
            Created paused in Google Ads, leading to {request.proposed.ad.final_url}
          </p>
          <p>{request.proposed.ad.headlines.join(' · ')}</p>
          <p className="text-muted-foreground">{request.proposed.ad.descriptions.join(' ')}</p>
        </div>
      ) : null}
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
      {children}
    </li>
  );
}

const REVIEW_VERDICTS: Record<string, string> = {
  AGREE: 'agreed with this suggestion',
  DISAGREE: 'disagreed with this suggestion',
  INSUFFICIENT_DATA: 'found too little data to judge this suggestion',
  UNAVAILABLE: 'could not run',
};

/**
 * A high-risk AI suggestion that a second AI model looked at. The fixed wording is ours;
 * the reason is the reviewer's. It never approves anything.
 */
function AiReviewNote({ value }: { value: NonNullable<ApprovalListItem['ai_review']> }) {
  return (
    <div className="space-y-1 rounded-md bg-muted px-3 py-2 text-sm">
      <p>
        A second AI check {REVIEW_VERDICTS[value.decision] ?? 'looked at this suggestion'}.{' '}
        {value.requires_human_review
          ? 'Autopilot will not apply it; you decide.'
          : 'You still decide.'}
      </p>
      {value.decision !== 'UNAVAILABLE' ? <p>{value.reason}</p> : null}
    </div>
  );
}

/**
 * How a change was decided: Copilot (an owner approved it) or Autopilot (applied by itself
 * within the owner's limits, with the limit and the actual change).
 */
function DecisionMode({ request }: { request: ApprovalListItem }) {
  if (request.status !== 'approved') return <span className="text-muted-foreground">—</span>;
  if (request.decided_mode !== 'autopilot') return <span>Copilot</span>;
  const record = request.autopilot;
  return (
    <span>
      <Badge className="mb-1">Autopilot</Badge>
      {record ? (
        <span className="block max-w-56 text-xs text-muted-foreground">
          {'action' in record ? (
            <>
              Deleted: {record.clicks} clicks and no sales or leads in {record.days} days, as you
              allowed in Settings.
            </>
          ) : (
            <>
              Budget {record.direction} of {Math.abs(record.change_pct)}%; your limit is{' '}
              {record.limit_pct}%.
            </>
          )}
        </span>
      ) : null}
    </span>
  );
}

/** The History's "In Google Ads" column: what the latest attempt did, and how many there were. */
function AttemptSummary({ request }: { request: ApprovalListItem }) {
  const [latest] = request.attempts;
  if (request.status !== 'approved') return <span className="text-muted-foreground">—</span>;
  if (!latest) {
    // Sample campaigns exist only in AdNest; older approvals predate the record.
    return <span className="text-muted-foreground">No record</span>;
  }
  const { text, tone } = describeAttempt(latest);
  return (
    <span className={tone === 'bad' ? 'text-destructive' : undefined}>
      {text}
      {request.attempts.length > 1 ? (
        <span className="block text-xs text-muted-foreground">
          {request.attempts.length} attempts
        </span>
      ) : null}
    </span>
  );
}

/**
 * The changes waiting for a decision, each with a short description of what would change and
 * why, numbered so an owner can name one to the AI ("reject 2"). Owners approve or reject
 * here; members only read. Shown on the Campaigns page, under "Ready to approve".
 */
export function WaitingApprovals({
  extra,
}: {
  /** More to show inside one request's card, such as the planned campaign behind it. */
  extra?: (request: ApprovalListItem) => ReactNode;
}) {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const pending = useWaitingApprovals();
  const { nameOf } = useMemberNames();
  const decide = useDecideApproval();
  const plan = useEntitlements();
  // While the plan loads, nothing is hidden: the API decides either way.
  const canApply = (request: ApprovalListItem) =>
    !plan.data ||
    (request.required_capabilities ?? []).every((c) => plan.data.capabilities.includes(c));
  const someNeedUpgrade = (pending.data?.data ?? []).some((request) => !canApply(request));
  const queue = useDecisionQueue();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const selectedIds = (pending.data?.data ?? [])
    .filter((request) => canApply(request) && selected.has(request.id) && !queue.has(request.id))
    .map((request) => request.id);

  function decideRequest(id: string, decision: 'approve' | 'reject', note?: string) {
    // The promise, not mutate's callbacks: those only run for the latest of several decisions.
    decide
      .mutateAsync({ id, input: note ? { decision, note } : { decision } })
      .then(() => toast.success(decision === 'approve' ? 'Approved and applied' : 'Rejected'))
      .catch((error: unknown) => toast.error(errorMessage(error)));
  }

  function toggleSelected(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      {isOwner && someNeedUpgrade ? (
        <NotAvailableNote>
          You can read and reject these recommendations. Approving them, so AdNest applies them in
          Google Ads, is not switched on.
        </NotAvailableNote>
      ) : null}
      <DataState
        query={pending}
        loadingRows={2}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          title: 'Nothing to approve',
          description:
            'Changes proposed for a campaign, or recommended by AdNest, wait here for a decision.',
        }}
      >
        {(page) => (
          <>
            {page.total > page.data.length ? (
              <p className="mb-3 text-sm text-muted-foreground">
                Showing the {page.data.length} most recent of {page.total} waiting requests. Decide
                some to see the rest.
              </p>
            ) : null}
            {isOwner && selectedIds.length > 0 ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
                <p className="text-sm text-muted-foreground">{selectedIds.length} ticked</p>
                <Button
                  size="sm"
                  variant="approve"
                  onClick={() => {
                    for (const id of selectedIds) decideRequest(id, 'approve');
                    setSelected(new Set());
                  }}
                >
                  Approve {selectedIds.length} ticked
                </Button>
              </div>
            ) : null}
            <ul className="space-y-3">
              {page.data.map((request, index) => (
                <PendingRequest
                  key={request.id}
                  number={index + 1}
                  request={request}
                  proposer={nameOf(request.requested_by)}
                  queued={queue.get(request.id)}
                  selected={selected.has(request.id)}
                  canApply={canApply(request)}
                  onToggle={
                    isOwner && canApply(request) && !queue.has(request.id)
                      ? () => toggleSelected(request.id)
                      : undefined
                  }
                  onDecide={
                    isOwner
                      ? (decision, note) => decideRequest(request.id, decision, note)
                      : undefined
                  }
                >
                  {extra?.(request)}
                </PendingRequest>
              ))}
            </ul>
          </>
        )}
      </DataState>
      {isOwner ? null : (
        <p className="text-sm text-muted-foreground">
          Only an owner of your organization can approve or reject changes.
        </p>
      )}
    </div>
  );
}

/**
 * Every change that was approved or rejected, newest first: who proposed and decided it, how
 * (an owner, or Autopilot within its limits) and what happened in Google Ads. Shown on the
 * Activity page.
 */
export function ApprovalHistory() {
  const [offset, setOffset] = useState(0);
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  return (
    <DataState
      query={decided}
      loadingRows={2}
      isEmpty={(page) => page.data.length === 0}
      empty={{ title: 'No decisions yet' }}
    >
      {(page) => (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Decided</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Decision</TableHead>
                  <TableHead>In Google Ads</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.data.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell className="align-top whitespace-nowrap text-muted-foreground tabular-nums">
                      {request.decided_at ? formatDateTime(request.decided_at) : '—'}
                    </TableCell>
                    {/* What changed and who proposed it, stacked, so the text has room. */}
                    <TableCell className="min-w-64 align-top whitespace-normal">
                      <p className="font-medium">{request.campaign_name}</p>
                      <p className="mt-0.5 text-muted-foreground">{describeApproval(request)}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Proposed by{' '}
                        {request.source === 'ai'
                          ? 'AdNest AI'
                          : request.source === 'rule'
                            ? 'AdNest rules'
                            : nameOf(request.requested_by)}
                      </p>
                    </TableCell>
                    <TableCell className="min-w-44 align-top whitespace-normal">
                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <Badge variant={request.status === 'approved' ? 'success' : 'secondary'}>
                          {request.status === 'approved' ? 'Approved' : 'Rejected'}
                        </Badge>
                        <span className="text-muted-foreground">
                          by{' '}
                          {request.decided_mode === 'autopilot'
                            ? 'Autopilot'
                            : nameOf(request.decided_by)}
                        </span>
                      </p>
                      {request.status === 'approved' ? (
                        <div className="mt-1.5 text-xs">
                          <DecisionMode request={request} />
                        </div>
                      ) : null}
                      {request.decision_note ? (
                        <p className="mt-1.5 max-w-xs text-sm text-muted-foreground">
                          “{request.decision_note}”
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-xs align-top whitespace-normal text-sm">
                      <AttemptSummary request={request} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination offset={offset} total={page.total} onChange={setOffset} />
        </>
      )}
    </DataState>
  );
}

const CONFIDENCE_LABELS = { low: 'Little data', medium: 'Some data', high: 'Plenty of data' };

/** A period's main figures in one line. */
function FiguresLine({ figures, currency }: { figures: DecisionFigures; currency: string }) {
  if (figures.days_with_data === 0) return <span>No figures</span>;
  return (
    <span className="tabular-nums">
      {formatMoney(figures.cost_micros, currency)} spent · {figures.clicks} clicks ·{' '}
      {figures.conversions} conversions
      {figures.cost_per_conversion_micros !== null
        ? ` · ${formatMoney(figures.cost_per_conversion_micros, currency)} each`
        : ''}
    </span>
  );
}

function OutcomeRow({ outcome, currency }: { outcome: DecisionOutcome; currency: string }) {
  return (
    <div className="space-y-0.5">
      <p className="font-medium">
        {outcome.window_days} days after the change{' '}
        <Badge variant="secondary" className="ml-1 align-middle">
          {CONFIDENCE_LABELS[outcome.confidence]}
        </Badge>
      </p>
      <p>
        Before: <FiguresLine figures={outcome.before} currency={currency} />
      </p>
      <p>
        After: <FiguresLine figures={outcome.after} currency={currency} />
      </p>
      {outcome.overlapping_changes > 0 ? (
        <p className="text-muted-foreground">
          {outcome.overlapping_changes} other change
          {outcome.overlapping_changes === 1 ? ' was' : 's were'} made to this campaign in these
          days.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Decision memory as a timeline, newest first: the situation and evidence, the figures when
 * it was decided, the AI check, the decision, what Google Ads confirmed, and performance
 * after the change. Shown on the Activity page.
 */
export function DecisionHistory() {
  const [offset, setOffset] = useState(0);
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  return (
    <DataState
      query={decided}
      loadingRows={2}
      isEmpty={(page) => page.data.length === 0}
      empty={{ title: 'No decisions yet' }}
    >
      {(page) => (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            Performance after a change is measured 7 and 30 days later. Other things change too
            (season, competitors, other edits), so it shows what happened after a change, not what
            the change caused.
          </p>
          <ol className="space-y-4 border-l pl-5">
            {page.data.map((request) => {
              const currency = request.previous.currency;
              const snapshot = request.decision_snapshot;
              return (
                <li
                  key={request.id}
                  className="relative space-y-2 rounded-xl border bg-card p-5 text-sm"
                >
                  <span
                    aria-hidden
                    className="absolute top-6 -left-[1.6rem] size-2.5 rounded-full bg-primary"
                  />
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-base font-medium">
                      {describeApproval(request)}
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        · {request.campaign_name}
                      </span>
                    </p>
                    <span className="text-muted-foreground tabular-nums">
                      {request.decided_at ? formatDate(request.decided_at) : '—'}
                    </span>
                  </div>
                  <p className="text-muted-foreground">
                    {request.source === 'ai'
                      ? 'Suggested by AdNest AI'
                      : request.source === 'rule'
                        ? 'Suggested by AdNest rules'
                        : `Proposed by ${nameOf(request.requested_by)}`}{' '}
                    on {formatDate(request.created_at)}
                  </p>
                  {request.reason ? <p>{request.reason}</p> : null}
                  {request.evidence?.length ? (
                    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      {request.evidence.map((item) => (
                        <li key={item.label}>
                          {item.label}: <span className="text-foreground">{item.value}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {snapshot ? (
                    <p>
                      <span className="text-muted-foreground">Last 14 days when decided: </span>
                      <FiguresLine figures={snapshot} currency={currency} /> (
                      {CONFIDENCE_LABELS[snapshot.confidence].toLowerCase()})
                    </p>
                  ) : null}
                  {request.ai_review ? <AiReviewNote value={request.ai_review} /> : null}
                  <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                    <div>
                      <Badge variant={request.status === 'approved' ? 'success' : 'secondary'}>
                        {request.status === 'approved' ? 'Approved' : 'Rejected'}
                      </Badge>{' '}
                      by{' '}
                      {request.decided_mode === 'autopilot'
                        ? 'Autopilot'
                        : nameOf(request.decided_by)}
                      {request.decision_note ? (
                        <span className="block text-muted-foreground">
                          “{request.decision_note}”
                        </span>
                      ) : null}
                    </div>
                    {request.status === 'approved' ? (
                      <div>
                        <span className="text-muted-foreground">In Google Ads: </span>
                        <AttemptSummary request={request} />
                      </div>
                    ) : null}
                  </div>
                  {request.outcomes?.length ? (
                    <div className="space-y-3 rounded-md bg-muted px-3 py-2">
                      {request.outcomes.map((outcome) => (
                        <OutcomeRow
                          key={outcome.window_days}
                          outcome={outcome}
                          currency={currency}
                        />
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <Pagination offset={offset} total={page.total} onChange={setOffset} />
        </>
      )}
    </DataState>
  );
}
