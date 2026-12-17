import { Fragment, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { AuditAction, AuditLogEntry, Profile } from '@adnest/shared';
import { PageHeader } from '@/components/PageHeader';
import { PAGE_SIZE, Pagination } from '@/components/Pagination';
import { DataState } from '@/components/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useMemberNames, useOrgActivity } from '@/hooks/queries';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ApprovalHistory, DecisionHistory } from './ApprovalLists';

const ACTION_LABELS: Record<AuditAction, string> = {
  'user.invited': 'Team member invited',
  'user.role_changed': 'Role changed',
  'user.org_role_changed': 'Team role changed',
  'user.disabled': 'Access disabled',
  'user.enabled': 'Access restored',
  'organization.created': 'Organization created',
  'organization.deleted': 'Organization deleted',
  'budget.updated': 'Budget changed',
  'organization.renamed': 'Organization renamed',
  'organization.business_setup_completed': 'Business setup finished',
  'user.removed_from_org': 'Team member removed',
  'user.profile_updated': 'Name changed',
  'user.avatar_updated': 'Profile picture changed',
  'user.avatar_removed': 'Profile picture removed',
  'user.deleted': 'Account deleted',
  'campaigns.sample_loaded': 'Sample campaigns loaded',
  'campaigns.sample_removed': 'Sample campaigns removed',
  'approval.requested': 'Change proposed',
  'approval.approved': 'Change approved',
  'approval.rejected': 'Change rejected',
  'connection.connected': 'Account connected',
  'connection.account_selected': 'Connected account chosen',
  'connection.disconnected': 'Account disconnected',
  'connection.synced': 'Data synced',
  'ai.suggestions_requested': 'AdNest analysis run',
  'ad_drafts.generated': 'Ad ideas written',
  'ad_draft.discarded': 'Ad idea discarded',
  'landing_pages.generated': 'Landing pages written',
  'landing_page.discarded': 'Landing page discarded',
  'business_profile.updated': 'Business profile updated',
  'business_profile.website_read': 'Website read by AdNest',
  'market_research.refreshed': 'Market research refreshed',
  'campaign_plan.generated': 'Campaign plan written',
  'campaign_plan.discarded': 'Campaign plan discarded',
  'campaign_plan.edited': 'Campaign plan edited',
  'ai.request_sent': 'Request sent to the AI',
  'ai.chat_saved': 'AI chat saved for the AI to remember',
  'ai.chat_cleared': 'AI chat cleared',
  'ai.saved_chats_deleted': 'AI told to forget earlier chats',
  'ai.chat_created': 'AI chat started',
  'ai.chat_moved': 'AI chat moved',
  'ai.chat_archived': 'AI chat archived',
  'ai.chat_restored': 'AI chat restored',
  'ai.folder_created': 'AI chat folder created',
  'ai.folder_renamed': 'AI chat folder renamed',
  'ai.folder_deleted': 'AI chat folder deleted',
  'ai.folder_memory_separated': 'AI memory kept separate for each folder',
  'ai.folder_memory_shared': 'AI memory shared by all folders',
  // Customers are not shown plans or payments (the owner, 2026-12-10).
  'subscription.updated': 'Features changed by AdNest',
  'billing.checkout_started': 'Older account action',
  'billing.portal_opened': 'Older account action',
  'autopilot.updated': 'Autopilot settings changed',
  'approval_emails.updated': 'Approval emails switched on or off',
  'zapier.connected': 'Zapier connected',
  'zapier.connection_revoked': 'Zapier connection ended',
  'zapier.disconnected': 'Zapier disconnected',
  'entitlement_override.added': 'Plan exception added',
  'entitlement_override.removed': 'Plan exception removed',
  // Past entries only: uploading reports was removed.
  'ad_report.uploaded': 'Ad report uploaded',
  'ad_report.removed': 'Ad report figures removed',
  'ai_context_recording.updated': 'AI context recording changed',
};

/** The label for an action, or the raw name for one this version does not know yet. */
const labelOf = (action: string): string =>
  action in ACTION_LABELS ? ACTION_LABELS[action as AuditAction] : action;

const PROVIDER_NAMES: Record<string, string> = {
  google_ads: 'Google Ads',
  shopify: 'Shopify',
  stripe: 'Stripe',
};

const BUDGET_FIELD_LABELS: Record<string, string> = {
  currency: 'currency',
  monthly_budget_micros: 'monthly budget',
  daily_cap_micros: 'daily cap',
  alert_thresholds: 'alert levels',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Which budget settings differ between the entry's before and after. */
function changedBudgetFields(entry: AuditLogEntry): string {
  const { from, to } = entry.metadata;
  if (!isRecord(from) || !isRecord(to)) return '—';
  const changed = Object.entries(BUDGET_FIELD_LABELS)
    .filter(([key]) => JSON.stringify(from[key]) !== JSON.stringify(to[key]))
    .map(([, label]) => label);
  if (changed.length === 0) return '—';
  const text = changed.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Plain-language detail for an entry, using names from the team list where possible. */
function describeEntry(entry: AuditLogEntry, members: Profile[]): string {
  if (entry.target_type === 'user') {
    const member = members.find((candidate) => candidate.id === entry.target_id);
    const email = member?.email ?? entry.metadata.email;
    const who = typeof email === 'string' ? email : 'A former team member';
    if (entry.action === 'user.role_changed' || entry.action === 'user.org_role_changed') {
      return `${who}: ${String(entry.metadata.from)} → ${String(entry.metadata.to)}`;
    }
    return who;
  }
  if (entry.target_type === 'budget') return changedBudgetFields(entry);
  if (entry.action === 'business_profile.updated') {
    const changed = entry.metadata.changed;
    return Array.isArray(changed)
      ? `${changed.length} answer${changed.length === 1 ? '' : 's'} changed`
      : '—';
  }
  if (entry.target_type === 'approval') {
    const campaign = entry.metadata.campaign;
    return typeof campaign === 'string' ? campaign : '—';
  }
  if (entry.target_type === 'connection') {
    const provider = PROVIDER_NAMES[String(entry.metadata.provider)] ?? 'Account';
    if (typeof entry.metadata.products === 'number') {
      return `${provider}: ${entry.metadata.products} products`;
    }
    if (typeof entry.metadata.campaigns === 'number') {
      return `${provider}: ${entry.metadata.campaigns} campaigns`;
    }
    if (typeof entry.metadata.transactions === 'number') {
      return `${provider}: ${entry.metadata.transactions} transactions`;
    }
    return provider;
  }
  if (entry.action === 'organization.renamed') {
    return `${String(entry.metadata.from)} → ${String(entry.metadata.to)}`;
  }
  if (entry.action === 'ai.suggestions_requested' || entry.action === 'ai.request_sent') {
    return `${String(entry.metadata.created)} added, ${String(entry.metadata.skipped)} left out`;
  }
  if (
    (entry.action === 'ai.chat_saved' || entry.action === 'ai.chat_cleared') &&
    typeof entry.metadata.exchanges === 'number'
  ) {
    return `${entry.metadata.exchanges} ${entry.metadata.exchanges === 1 ? 'message' : 'messages'}`;
  }
  if (entry.action === 'ai.saved_chats_deleted' && typeof entry.metadata.deleted === 'number') {
    return `${entry.metadata.deleted} saved ${entry.metadata.deleted === 1 ? 'chat' : 'chats'}`;
  }
  if (entry.action === 'campaigns.sample_loaded') {
    return `${String(entry.metadata.count)} campaigns`;
  }
  if (entry.action === 'campaigns.sample_removed') {
    return `${String(entry.metadata.count)} campaigns, ${String(entry.metadata.requests)} change requests`;
  }
  const name = entry.metadata.name;
  return typeof name === 'string' ? name : '—';
}

/** Routine bookkeeping: shown, but quieter than a decision or a change. */
const ROUTINE = new Set<string>([
  'connection.synced',
  'ai.request_sent',
  'business_profile.website_read',
  'market_research.refreshed',
]);
/** Decisions and changes to what runs: they carry the page's weight. */
const DECISIONS = new Set<string>([
  'approval.approved',
  'approval.rejected',
  'approval.requested',
  'autopilot.updated',
  'connection.disconnected',
]);

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** The page's entries under one heading per day, newest first (the order they arrive in). */
function byDay(entries: AuditLogEntry[]) {
  const days: { day: string; entries: AuditLogEntry[] }[] = [];
  for (const entry of entries) {
    const day = formatDate(entry.created_at);
    if (days.at(-1)?.day === day) days.at(-1)!.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

/**
 * What happened in the organization: the recorded events, and (`?view=approvals`) every
 * change that was approved or rejected, which used to be the Approvals page's History, and
 * (`?view=decisions`) the same decisions as a timeline with their evidence and outcomes.
 */
export function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('view');
  const view = requested === 'approvals' || requested === 'decisions' ? requested : 'events';
  const [offset, setOffset] = useState(0);
  const activity = useOrgActivity({ limit: PAGE_SIZE, offset });
  const { team, nameOf: actorLabel } = useMemberNames();

  return (
    <>
      <PageHeader title="Activity" />
      <Tabs
        value={view}
        onValueChange={(next) =>
          setParams(next === 'events' ? {} : { view: next }, { replace: true })
        }
        className="gap-4"
      >
        <TabsList className="h-auto max-w-full justify-start overflow-x-auto [scrollbar-width:none] group-data-horizontal/tabs:h-auto *:shrink-0">
          <TabsTrigger value="events" className="px-4 py-1.5">
            Events
            {activity.data ? (
              <span className="ml-1.5 text-muted-foreground tabular-nums">
                {activity.data.total.toLocaleString()}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="approvals" className="px-4 py-1.5">
            Approval history
          </TabsTrigger>
          <TabsTrigger value="decisions" className="px-4 py-1.5">
            Decision history
          </TabsTrigger>
        </TabsList>
        <TabsContent value="decisions" className="text-base">
          <DecisionHistory />
        </TabsContent>
        <TabsContent value="approvals" className="text-base">
          <ApprovalHistory />
        </TabsContent>
        <TabsContent value="events" className="text-base">
          <DataState
            query={activity}
            isEmpty={(page) => page.data.length === 0}
            empty={{
              title: 'No activity yet',
              description:
                'Invitations and changes to your team and budget appear here as they happen.',
            }}
          >
            {(page) => (
              <>
                <div className="overflow-hidden rounded-xl border bg-card">
                  <Table data-stack>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-28">Time</TableHead>
                        <TableHead>What</TableHead>
                        <TableHead>Details</TableHead>
                        <TableHead className="w-32">By</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {byDay(page.data).map(({ day, entries }) => (
                        <Fragment key={day}>
                          <TableRow className="hover:bg-transparent">
                            <TableCell
                              colSpan={4}
                              className="bg-muted/50 py-1.5 text-xs font-semibold text-muted-foreground"
                            >
                              {day}
                            </TableCell>
                          </TableRow>
                          {entries.map((entry) => {
                            const routine = ROUTINE.has(entry.action);
                            return (
                              <TableRow
                                key={entry.id}
                                className={cn(routine && 'text-muted-foreground')}
                              >
                                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                                  {timeOnly.format(new Date(entry.created_at))}
                                </TableCell>
                                <TableCell
                                  data-label="What"
                                  className={cn(
                                    routine ? 'font-normal' : 'font-medium',
                                    DECISIONS.has(entry.action) && 'font-semibold',
                                  )}
                                >
                                  {labelOf(entry.action)}
                                </TableCell>
                                <TableCell data-label="Details" className="text-muted-foreground">
                                  {describeEntry(entry, team)}
                                </TableCell>
                                <TableCell data-label="By">
                                  {actorLabel(entry.actor_id, entry.actor_kind)}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </Fragment>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <Pagination offset={offset} total={page.total} onChange={setOffset} />
              </>
            )}
          </DataState>
        </TabsContent>
      </Tabs>
    </>
  );
}
