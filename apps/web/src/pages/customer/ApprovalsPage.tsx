import { useState } from 'react';
import { ClockIcon, ListChecksIcon } from '@/components/icons';
import { toast } from 'sonner';
import type { ApprovalListItem } from '@adnest/shared';
import { useCurrentUser } from '@/auth/AuthContext';
import { AiAssistant } from '@/components/AiAssistant';
import { BusinessContext } from '@/components/BusinessContext';
import { UpgradePrompt } from '@/components/UpgradePrompt';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { Metric } from '@/components/Metric';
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
  paymentReturnPending,
  useApprovals,
  useDecideApproval,
  useEntitlements,
  useMemberNames,
  useWaitingApprovals,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { describeAttempt } from '@/lib/changeAttempts';
import { errorMessage, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** The longest note the API accepts with a decision. */
const MAX_NOTE_LENGTH = 500;

/** A change waiting for a decision, with the controls to decide it when `onDecide` is given. */
function PendingRequest({
  number,
  request,
  proposer,
  deciding,
  disabled,
  canApply,
  onDecide,
}: {
  /** Its place in the waiting list, which the owner can name to the AI ("reject 2"). */
  number: number;
  request: ApprovalListItem;
  proposer: string;
  /** The decision being sent for this request right now, if any. */
  deciding: 'approve' | 'reject' | null;
  disabled: boolean;
  /**
   * The plan includes applying this kind of change (as the API reports). When it does not,
   * the recommendation still shows, with Reject, and the page shows one upgrade note.
   */
  canApply: boolean;
  /** Absent for members, who cannot decide. */
  onDecide?: (decision: 'approve' | 'reject', note: string | undefined) => void;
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
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1">
          <p className="font-medium">
            <span
              className="mr-2 inline-flex min-w-6 items-center justify-center rounded-full bg-muted px-1.5 py-0.5 align-middle text-xs font-semibold text-muted-foreground tabular-nums"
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
                disabled={disabled}
                aria-label={`Approve: ${title} (${request.campaign_name})`}
                onClick={() => decide('approve')}
              >
                {deciding === 'approve' ? 'Approving…' : 'Approve'}
              </Button>
            ) : (
              <span className="self-center text-xs text-muted-foreground">
                Recommendation only on your plan
              </span>
            )}
            <Button
              size="sm"
              variant="reject"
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
      {request.other_platforms ? <OtherPlatformsNote value={request.other_platforms} /> : null}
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
    </li>
  );
}

/**
 * How a change was decided: Copilot (an owner approved it) or Autopilot (applied by itself
 * within the owner's limits, with the limit and the actual change).
 */
const PLATFORM_NAMES: Record<string, { name: string; manager: string }> = {
  meta_ads: { name: 'Meta', manager: 'Meta Ads Manager' },
  tiktok_ads: { name: 'TikTok', manager: 'TikTok Ads Manager' },
};

/**
 * An AI suggestion that leans on uploaded Meta / TikTok figures: AdNest can make only the
 * Google Ads half, and Autopilot never applies it. The fixed wording is ours; the step is
 * the AI's.
 */
function OtherPlatformsNote({
  value,
}: {
  value: NonNullable<ApprovalListItem['other_platforms']>;
}) {
  const platforms = value.platforms.map((p) => PLATFORM_NAMES[p] ?? { name: p, manager: p });
  const names = platforms.map((p) => p.name).join(' and ');
  const managers = platforms.map((p) => p.manager).join(' or ');
  return (
    <div className="space-y-1 rounded-md bg-muted px-3 py-2 text-sm">
      <p>
        Based partly on the {names} figures you uploaded. AdNest makes only the Google Ads change;
        Autopilot never applies this one.
      </p>
      {value.owner_step ? (
        <p>
          Your part, in {managers}: {value.owner_step}
        </p>
      ) : (
        <p>Check those figures are recent before approving.</p>
      )}
    </div>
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

function DecisionMode({ request }: { request: ApprovalListItem }) {
  if (request.status !== 'approved') return <span className="text-muted-foreground">—</span>;
  if (request.decided_mode !== 'autopilot') return <span>Copilot</span>;
  const record = request.autopilot;
  return (
    <span>
      <Badge className="mb-1">Autopilot</Badge>
      {record ? (
        <span className="block max-w-56 text-xs text-muted-foreground">
          Budget {record.direction} of {Math.abs(record.change_pct)}%; your limit is{' '}
          {record.limit_pct}%.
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

export function ApprovalsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';
  const [offset, setOffset] = useState(0);
  // Both lists start hidden (the owner's choice); their bars still show the counts. With the
  // waiting list hidden the AI chat takes the whole width.
  const [waitingOpen, setWaitingOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const pending = useWaitingApprovals();
  const decided = useApprovals({ state: 'decided', limit: PAGE_SIZE, offset });
  const { nameOf } = useMemberNames();
  const decide = useDecideApproval();
  const plan = useEntitlements();
  // While the plan loads, nothing is hidden: the API decides either way.
  const canApply = (request: ApprovalListItem) =>
    !plan.data ||
    (request.required_capabilities ?? []).every((c) => plan.data.capabilities.includes(c));
  const someNeedUpgrade = (pending.data?.data ?? []).some((request) => !canApply(request));

  function decideRequest(
    request: ApprovalListItem,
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
      <PageHeader title="Approvals" />
      <BusinessContext className="-mt-2 mb-4" />
      {paymentReturnPending() ? (
        <p className="mb-4 rounded-lg bg-muted px-3 py-2 text-sm" role="status">
          Thank you. Your plan updates as soon as Stripe confirms the payment, and Approve appears
          here then.
        </p>
      ) : null}
      {isOwner && someNeedUpgrade ? (
        <UpgradePrompt capabilities={['GOOGLE_ADS_WRITE']} className="mb-4">
          Your plan gets AdNest’s full analysis and recommendations. With an upgrade you approve
          them here and AdNest applies them in Google Ads, checked first and read back after.
        </UpgradePrompt>
      ) : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <Metric
          title="Waiting"
          icon={<ClockIcon className="size-4" />}
          value={pending.data?.total ?? 0}
          display={pending.data ? undefined : '—'}
        />
        <Metric
          title="Decided"
          icon={<ListChecksIcon className="size-4" />}
          value={decided.data?.total ?? 0}
          display={decided.data ? undefined : '—'}
        />
      </div>

      {/* Owners get the AI chat beside the waiting list, which is where it proposes into.
          The chat has the larger share, and all of the width when the list is hidden. */}
      <div
        className={cn(
          'grid items-start gap-4',
          isOwner && waitingOpen && 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
        )}
      >
        <div className="min-w-0">
          <CollapsibleSection
            title="Waiting for a decision"
            count={pending.data?.total}
            open={waitingOpen}
            onOpenChange={setWaitingOpen}
          >
            <DataState
              query={pending}
              loadingRows={2}
              isEmpty={(page) => page.data.length === 0}
              empty={{
                title: 'Nothing to approve',
                description:
                  'Changes proposed from the Campaigns page, or suggested by AdNest AI, wait here for a decision.',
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
                    {page.data.map((request, index) => (
                      <PendingRequest
                        key={request.id}
                        number={index + 1}
                        request={request}
                        proposer={nameOf(request.requested_by)}
                        disabled={decide.isPending}
                        canApply={canApply(request)}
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
          </CollapsibleSection>
        </div>
        {isOwner ? (
          <aside className="h-[min(46rem,calc(100svh-11rem))] min-h-[30rem] overflow-hidden rounded-3xl border bg-card shadow-xs lg:sticky lg:top-0">
            <AiAssistant />
          </aside>
        ) : null}
      </div>

      <CollapsibleSection
        title="History"
        count={decided.data?.total}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        className="mt-4"
      >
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
                      <TableHead>Mode</TableHead>
                      <TableHead>In Google Ads</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.data.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {request.decided_at ? formatDateTime(request.decided_at) : '—'}
                        </TableCell>
                        <TableCell className="font-medium whitespace-normal">
                          {request.campaign_name}
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground">
                          {describeApproval(request)}
                        </TableCell>
                        <TableCell>
                          {request.source === 'ai'
                            ? 'AdNest AI'
                            : request.source === 'rule'
                              ? 'AdNest rules'
                              : nameOf(request.requested_by)}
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
                        <TableCell>
                          {request.decided_mode === 'autopilot'
                            ? 'Autopilot'
                            : nameOf(request.decided_by)}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <DecisionMode request={request} />
                        </TableCell>
                        <TableCell className="max-w-xs whitespace-normal text-sm">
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
      </CollapsibleSection>
    </>
  );
}
