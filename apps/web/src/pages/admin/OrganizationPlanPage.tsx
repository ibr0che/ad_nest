import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeftIcon } from '@/components/icons';
import { Link, useLocation, useParams } from 'react-router';
import { toast } from 'sonner';
import { useSavedNote } from '@/components/SavedNote';
import {
  CAPABILITIES,
  LIMIT_KEYS,
  PLAN_IDS,
  SUBSCRIPTION_STATUSES,
  type AdminEntitlements,
  type Capability,
  type CreateEntitlementOverrideInput,
  type EntitlementOverride,
  type LimitKey,
  type PlanId,
  type Subscription,
  type SubscriptionStatus,
} from '@adnest/shared';
import { FormError } from '@/components/FormField';
import { PageHeader } from '@/components/PageHeader';
import { FEATURE_LABELS, RESERVED_LABELS } from '@/lib/features';
import { DataState } from '@/components/states';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useAddEntitlementOverride,
  useAdminAiContextRecording,
  useAdminEntitlements,
  useRemoveEntitlementOverride,
  useSetAiContextRecording,
  useSetSubscription,
} from '@/hooks/queries';
import { errorMessage, formatDate } from '@/lib/format';
import { formatMoney, inputToMicros } from '@/lib/money';

const SELECT =
  'h-9 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const INPUT = SELECT;

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'Trialing',
  active: 'Active',
  past_due: 'Past due',
  canceled: 'Cancelled',
  suspended: 'Suspended',
};

const LIMIT_LABELS: Record<LimitKey, string> = {
  maxGoogleAdsAccounts: 'Google Ads accounts',
  maxShopifyStores: 'Shopify stores',
  maxMonthlyAdSpend: 'Monthly ad spend (USD)',
  maxAIUsage: 'AI requests per period',
  maxCreativeGenerations: 'Ad idea batches per period',
  maxLandingPageBuilds: 'Landing page builds per period',
  maxTeamMembers: 'Team members',
};

const SPEND_CURRENCY = 'USD';

/** "growth" → "Growth". Labels only: what a plan includes is decided by the API. */
function planLabel(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * A capability in words: built features by their own name, reserved ones by the name the
 * "coming later" lists use. Copilot is no feature of its own: it is the way of
 * working that applying approved changes gives.
 */
function capabilityLabel(capability: Capability): string {
  const built = FEATURE_LABELS[capability];
  if (built) return built;
  if (capability === 'COPILOT') return 'Copilot (comes with applying approved changes)';
  return `${RESERVED_LABELS[capability] ?? capability} (coming later)`;
}

function formatLimit(key: LimitKey, value: number | null): string {
  if (value === null) return 'No limit';
  if (key === 'maxMonthlyAdSpend') return formatMoney(value, SPEND_CURRENCY);
  return new Intl.NumberFormat().format(value);
}

/** A date input's value ("2026-12-01") ↔ midnight UTC that day. */
function toDateInput(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : '';
}
function fromDateInput(value: string): string | null {
  return value ? `${value}T00:00:00.000Z` : null;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** What the organization gets now, from its row and exceptions, as the API worked it out. */
function ResultCard({ data }: { data: AdminEntitlements }) {
  const e = data.entitlements;
  return (
    <Card>
      <CardHeader>
        <CardTitle>In effect now</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold">{e.plan_name}</span>
          <Badge variant={e.active ? 'secondary' : 'destructive'}>
            {e.active ? 'Plan applies' : 'Not active: nothing applies'}
          </Badge>
          {e.source === 'default' ? (
            <Badge variant="outline">No subscription row: default plan</Badge>
          ) : null}
        </div>
        {e.scheduled_change ? (
          <p className="text-sm text-muted-foreground">
            Changes to {planLabel(e.scheduled_change.plan)} on{' '}
            {formatDate(e.scheduled_change.effective_at)}.
          </p>
        ) : null}
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Limit</TableHead>
                <TableHead className="text-right">Allowed</TableHead>
                <TableHead className="text-right">Used</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {LIMIT_KEYS.map((key) => (
                <TableRow key={key}>
                  <TableCell>{LIMIT_LABELS[key]}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatLimit(key, e.limits[key] ?? null)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">
                    {key === 'maxMonthlyAdSpend'
                      ? 'Reported in the account currency'
                      : new Intl.NumberFormat().format(e.usage[key] ?? 0)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Capabilities ({e.capabilities.length})</h3>
          {e.capabilities.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {e.capabilities.map((c) => (
                <li key={c}>
                  <Badge variant="secondary">{capabilityLabel(c)}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">None.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SubscriptionCard({
  organizationId,
  subscription,
}: {
  organizationId: string;
  subscription: Subscription | null;
}) {
  const save = useSetSubscription(organizationId);
  const saved = useSavedNote();
  const [plan, setPlan] = useState<PlanId>(subscription?.plan_id ?? 'starter');
  const [status, setStatus] = useState<SubscriptionStatus>(subscription?.status ?? 'active');
  const [periodEnd, setPeriodEnd] = useState(toDateInput(subscription?.current_period_end));
  const [scheduledPlan, setScheduledPlan] = useState<PlanId | ''>(
    subscription?.scheduled_plan_id ?? '',
  );
  const [scheduledAt, setScheduledAt] = useState(toDateInput(subscription?.scheduled_change_at));
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if ((scheduledPlan === '') !== (scheduledAt === '')) {
      setError('A scheduled change needs both a plan and a date.');
      return;
    }
    try {
      await save.mutateAsync({
        plan_id: plan,
        status,
        current_period_end: fromDateInput(periodEnd),
        scheduled_plan_id: scheduledPlan === '' ? null : scheduledPlan,
        scheduled_change_at: fromDateInput(scheduledAt),
      });
      saved.flash('Plan saved');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscription</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          {subscription ? (
            <p className="text-sm text-muted-foreground">
              Last changed {formatDate(subscription.updated_at)}. Period started{' '}
              {formatDate(subscription.current_period_start)}.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              No subscription row yet: the organization is on the default plan. Saving creates one.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Plan">
              <select
                className={SELECT}
                value={plan}
                onChange={(e) => setPlan(e.target.value as PlanId)}
              >
                {PLAN_IDS.map((id) => (
                  <option key={id} value={id}>
                    {planLabel(id)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select
                className={SELECT}
                value={status}
                onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}
              >
                {SUBSCRIPTION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Period ends (UTC, optional)">
              <input
                type="date"
                className={INPUT}
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
              />
            </Field>
            <div />
            <Field label="Scheduled plan (optional)">
              <select
                className={SELECT}
                value={scheduledPlan}
                onChange={(e) => setScheduledPlan(e.target.value as PlanId | '')}
              >
                <option value="">No scheduled change</option>
                {PLAN_IDS.map((id) => (
                  <option key={id} value={id}>
                    {planLabel(id)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Scheduled from (UTC)">
              <input
                type="date"
                className={INPUT}
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
              />
            </Field>
          </div>
          <p className="text-sm text-muted-foreground">
            Cancelled keeps the plan until the period ends (no end date: nothing applies). Suspended
            removes everything, exceptions included. Changes apply at once and are recorded in the
            audit log.
          </p>
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" className="press" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save subscription'}
            </Button>
            {saved.note}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function describeOverride(o: EntitlementOverride): string {
  if (o.kind === 'set_limit' && o.limit_key) {
    return `${LIMIT_LABELS[o.limit_key]}: ${formatLimit(o.limit_key, o.limit_value)}`;
  }
  const what = o.capability ? capabilityLabel(o.capability) : 'Unknown';
  return `${o.kind === 'grant_capability' ? 'Grant' : 'Revoke'} ${what}`;
}

function overrideState(o: EntitlementOverride, now: number): string {
  if (Date.parse(o.starts_at) > now) return 'Starts later';
  if (o.ends_at && Date.parse(o.ends_at) <= now) return 'Ended';
  return 'In effect';
}

function AddOverrideForm({ organizationId }: { organizationId: string }) {
  const add = useAddEntitlementOverride(organizationId);
  const [kind, setKind] = useState<CreateEntitlementOverrideInput['kind']>('grant_capability');
  const [capability, setCapability] = useState<Capability>(CAPABILITIES[0]);
  const [limitKey, setLimitKey] = useState<LimitKey>('maxAIUsage');
  const [limitValue, setLimitValue] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!reason.trim()) {
      setError('Give a reason. Only admins can read it.');
      return;
    }
    const ends_at = fromDateInput(endsAt);
    let input: CreateEntitlementOverrideInput;
    if (kind === 'set_limit') {
      let value: number | null = null;
      const typed = limitValue.trim();
      if (typed) {
        value =
          limitKey === 'maxMonthlyAdSpend'
            ? inputToMicros(typed)
            : /^\d+$/.test(typed)
              ? Number(typed)
              : null;
        if (value === null) {
          setError(
            limitKey === 'maxMonthlyAdSpend'
              ? 'Type an amount in US dollars, such as 50000.'
              : 'Type a whole number, or leave it empty for no limit.',
          );
          return;
        }
      }
      input = { kind, limit_key: limitKey, limit_value: value, ends_at, reason: reason.trim() };
    } else {
      input = { kind, capability, ends_at, reason: reason.trim() };
    }
    try {
      await add.mutateAsync(input);
      toast.success('Exception added');
      setLimitValue('');
      setEndsAt('');
      setReason('');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <h3 className="text-sm font-medium">Add an exception</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <select
            className={SELECT}
            value={kind}
            onChange={(e) => setKind(e.target.value as CreateEntitlementOverrideInput['kind'])}
          >
            <option value="grant_capability">Grant a capability</option>
            <option value="revoke_capability">Revoke a capability</option>
            <option value="set_limit">Set a limit</option>
          </select>
        </Field>
        {kind === 'set_limit' ? (
          <>
            <Field label="Limit">
              <select
                className={SELECT}
                value={limitKey}
                onChange={(e) => setLimitKey(e.target.value as LimitKey)}
              >
                {LIMIT_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {LIMIT_LABELS[key]}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={
                limitKey === 'maxMonthlyAdSpend'
                  ? 'Value in US dollars (empty: no limit)'
                  : 'Value (empty: no limit)'
              }
            >
              <input
                className={INPUT}
                inputMode="decimal"
                value={limitValue}
                onChange={(e) => setLimitValue(e.target.value)}
              />
            </Field>
          </>
        ) : (
          <Field label="Capability">
            <select
              className={SELECT}
              value={capability}
              onChange={(e) => setCapability(e.target.value as Capability)}
            >
              {CAPABILITIES.map((c) => (
                <option key={c} value={c}>
                  {capabilityLabel(c)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Ends (UTC, optional)">
          <input
            type="date"
            className={INPUT}
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
          />
        </Field>
        <Field label="Reason (admins only)">
          <input
            className={INPUT}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
      <FormError message={error} />
      <Button type="submit" disabled={add.isPending}>
        {add.isPending ? 'Adding…' : 'Add exception'}
      </Button>
    </form>
  );
}

function OverridesCard({
  organizationId,
  overrides,
}: {
  organizationId: string;
  overrides: EntitlementOverride[];
}) {
  const remove = useRemoveEntitlementOverride(organizationId);
  const [toRemove, setToRemove] = useState<EntitlementOverride | null>(null);
  const [now] = useState(() => Date.now());

  function confirmRemove() {
    if (!toRemove) return;
    remove.mutate(toRemove.id, {
      onSuccess: () => toast.success('Exception removed'),
      onError: (e) => toast.error(errorMessage(e)),
      onSettled: () => setToRemove(null),
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Exceptions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-sm text-muted-foreground">
          A revoke beats a grant; the newest limit wins. Exceptions do not apply while the
          subscription is suspended.
        </p>
        {overrides.length === 0 ? (
          <p className="text-sm text-muted-foreground">No exceptions.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Exception</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overrides.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="font-medium">{describeOverride(o)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div>{overrideState(o, now)}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatDate(o.starts_at)} – {o.ends_at ? formatDate(o.ends_at) : 'no end'}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-muted-foreground">
                      {o.reason}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={remove.isPending}
                        aria-label={`Remove ${describeOverride(o)}`}
                        onClick={() => setToRemove(o)}
                      >
                        Remove
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <AddOverrideForm organizationId={organizationId} />
      </CardContent>

      <AlertDialog open={toRemove !== null} onOpenChange={(open) => !open && setToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this exception?</AlertDialogTitle>
            <AlertDialogDescription>
              {toRemove ? describeOverride(toRemove) : ''}. The organization goes back to what its
              plan allows at once. The removal is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                confirmRemove();
              }}
            >
              {remove.isPending ? 'Removing…' : 'Remove exception'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Admin: one organization's plan, status, scheduled change and exceptions. */
/** Whether this organization's AI calls (prompt and answer) are saved for later checks. */
function AiContextCard({ organizationId }: { organizationId: string }) {
  const query = useAdminAiContextRecording(organizationId);
  const save = useSetAiContextRecording(organizationId);
  return (
    <Card>
      <CardHeader>
        <CardTitle>AI context recording</CardTitle>
      </CardHeader>
      <CardContent>
        <DataState query={query} loadingRows={1}>
          {(d) => (
            <div className="space-y-3 text-sm">
              <p>
                {!d.server_enabled
                  ? 'Off on this server (AI_CONTEXT_RECORDING), so nothing is saved for any organization.'
                  : d.opted_out
                    ? 'Off for this organization: its AI prompts and answers are not saved.'
                    : 'On: each AI prompt and answer is saved for 13 months (admins only).'}
              </p>
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate(
                    { opted_out: !d.opted_out },
                    {
                      onSuccess: () => toast.success('Saved'),
                      onError: (error) => toast.error(error.message),
                    },
                  )
                }
              >
                {d.opted_out ? 'Record this organization' : 'Stop recording this organization'}
              </Button>
            </div>
          )}
        </DataState>
      </CardContent>
    </Card>
  );
}

export function OrganizationPlanPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const name = (location.state as { name?: string } | null)?.name;
  const data = useAdminEntitlements(id);

  return (
    <>
      <Link
        to={`/admin/organizations/${id}`}
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-4" aria-hidden /> {name ?? 'Organization'}
      </Link>
      <PageHeader title={name ? `Plan for ${name}` : 'Organization plan'} />
      <DataState query={data} loadingRows={4}>
        {(d) => (
          <div className="grid max-w-3xl gap-4">
            <ResultCard data={d} />
            <SubscriptionCard
              // A new key resets the form when the saved row changes.
              key={d.subscription?.updated_at ?? 'none'}
              organizationId={id}
              subscription={d.subscription}
            />
            <OverridesCard organizationId={id} overrides={d.overrides} />
            <AiContextCard organizationId={id} />
          </div>
        )}
      </DataState>
    </>
  );
}
