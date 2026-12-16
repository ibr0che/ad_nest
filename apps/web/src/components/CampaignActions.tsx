import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  CAMPAIGN_PLAN_BRIEF_MAX,
  LANDING_PAGE_NOTE_MAX,
  type AiSuggestionsResponse,
  type ApprovalRequest,
} from '@adnest/shared';
import {
  ChooseProduct,
  LandingIdeas,
  savedLandingEntries,
  type LandingEntry,
} from '@/components/LandingPageIdeas';
import { NotAvailableNote } from '@/components/NotAvailableNote';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  useAiSuggestionStatus,
  useGenerateCampaignPlan,
  useGenerateLandingPages,
  useLandingPages,
  usePlanAllows,
  useSuggestApprovals,
} from '@/hooks/queries';
import { describeApproval } from '@/lib/approvals';
import { errorMessage } from '@/lib/format';

/** Where waiting changes are decided and campaign plans are listed and edited. */
const WAITING_PATH = '/app/campaigns?view=waiting';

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

/** A button that opens a side sheet holding one action. */
function ActionSheet({
  label,
  title,
  description,
  open,
  onOpenChange,
  aiOff,
  children,
}: {
  label: string;
  /** The server has no AI model: the action cannot run, and the sheet says so. */
  aiOff: boolean;
  title: string;
  description: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm">
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6 text-sm">
          {aiOff ? (
            <p className="text-muted-foreground">
              AdNest’s AI is not switched on for this server yet, so this cannot run.
            </p>
          ) : null}
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Failure({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/10 p-4">
      <p className="font-medium text-destructive">Nothing was changed.</p>
      <p className="whitespace-pre-line">{children}</p>
    </div>
  );
}

/** Reviews every campaign; what passes AdNest's checks joins the approval list. */
function Analysis({ aiOff }: { aiOff: boolean }) {
  const [open, setOpen] = useState(false);
  const allowed = usePlanAllows('AI_ADVISOR');
  const suggest = useSuggestApprovals();
  const [result, setResult] = useState<AiSuggestionsResponse | null>(null);
  const allApplied =
    !!result?.created.length && result.created.every((c) => c.decided_mode === 'autopilot');
  return (
    <ActionSheet
      label="Run AdNest analysis"
      title="AdNest analysis"
      description="AdNest reviews every campaign against your figures and proposes changes. Each one passes AdNest's checks and waits for your approval (or Autopilot, within your limits)."
      open={open}
      onOpenChange={setOpen}
      aiOff={aiOff}
    >
      {allowed === false ? (
        <NotAvailableNote>Have AdNest review your campaigns and propose changes.</NotAvailableNote>
      ) : (
        <Button
          disabled={suggest.isPending || aiOff}
          onClick={() =>
            suggest.mutate(undefined, {
              onSuccess: (answer) => {
                setResult(answer);
                toast.success(changesSummary(answer.created) || 'No changes proposed');
              },
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        >
          {suggest.isPending ? 'Analysing your campaigns…' : 'Run the analysis'}
        </Button>
      )}
      {suggest.error ? <Failure>{errorMessage(suggest.error)}</Failure> : null}
      {result ? (
        <div className="space-y-3">
          {result.summary ? <p className="whitespace-pre-line">{result.summary}</p> : null}
          {result.created.length > 0 ? (
            <div className="space-y-3 rounded-xl border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{changesSummary(result.created)}</p>
                <Button asChild size="sm" variant="outline">
                  {allApplied ? (
                    <Link to="/app/activity?view=approvals">See in Activity</Link>
                  ) : (
                    <Link to={WAITING_PATH} onClick={() => setOpen(false)}>
                      Review them
                    </Link>
                  )}
                </Button>
              </div>
              <div className="divide-y border-t">
                {result.created.map((change) => (
                  <div key={change.id} className="space-y-0.5 pt-3 pb-3 last:pb-0">
                    <p className="font-medium">{change.campaign_name}</p>
                    <p>{describeApproval(change)}</p>
                    {change.reason ? (
                      <p className="text-muted-foreground">{change.reason}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-muted-foreground">No changes proposed.</p>
          )}
          {result.skipped.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              {result.skipped.map((item, index) => (
                <li key={index}>
                  Left out: {item.campaign_name ?? 'Unknown campaign'}, {item.why}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </ActionSheet>
  );
}

/**
 * Builds a Search campaign plan from a short brief. The plan then appears under "Awaiting
 * approval", where it is edited, sent for approval and launched as before.
 */
function PlanCampaign({ aiOff }: { aiOff: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const allowed = usePlanAllows('CAMPAIGN_PLANNING');
  const generate = useGenerateCampaignPlan();
  const [brief, setBrief] = useState('');
  const text = brief.trim();
  return (
    <ActionSheet
      label="Plan campaign"
      title="Plan a new campaign"
      description="Say what the campaign is for. AdNest plans the ad groups, keywords and ads and checks them. Nothing reaches Google Ads until you approve, and new campaigns are created paused."
      open={open}
      onOpenChange={setOpen}
      aiOff={aiOff}
    >
      {allowed === false ? (
        <NotAvailableNote>
          Have AdNest plan a new Search campaign from a short brief.
        </NotAvailableNote>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            generate.mutate(
              { brief: text },
              {
                onSuccess: (written) => {
                  setBrief('');
                  setOpen(false);
                  toast.success(
                    written.status === 'proposed'
                      ? 'Campaign plan built and sent for your approval'
                      : 'Campaign plan ready to review',
                  );
                  void navigate(WAITING_PATH);
                },
                onError: (error) => toast.error(errorMessage(error)),
              },
            );
          }}
        >
          <label className="block space-y-1">
            <span className="font-medium">What is the campaign for?</span>
            <textarea
              className="min-h-24 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              value={brief}
              maxLength={CAMPAIGN_PLAN_BRIEF_MAX}
              placeholder="For example: leather boots for women in Austin, about $30 a day"
              onChange={(event) => setBrief(event.target.value)}
            />
          </label>
          <Button type="submit" disabled={text.length < 5 || generate.isPending || aiOff}>
            {generate.isPending ? 'Planning…' : 'Build the plan'}
          </Button>
        </form>
      )}
      {generate.error ? <Failure>{errorMessage(generate.error)}</Failure> : null}
    </ActionSheet>
  );
}

/** Landing page ideas for a product, previewed in a temporary sandbox. */
function LandingPages({ aiOff }: { aiOff: boolean }) {
  const [open, setOpen] = useState(false);
  const allowed = usePlanAllows('LANDING_PAGE_BUILDER');
  const generate = useGenerateLandingPages();
  const saved = useLandingPages();
  const [fresh, setFresh] = useState<LandingEntry | null>(null);
  const canPreview = saved.data?.sandbox_preview === true;
  const shown = new Set(fresh?.drafts.map((d) => d.id) ?? []);
  const entries = [
    ...(fresh ? [fresh] : []),
    ...savedLandingEntries(saved.data?.data ?? [], shown),
  ];

  function write(product: { id?: string; title: string }, note: string) {
    const base = { key: `fresh-${Date.now()}`, created_at: new Date().toISOString() };
    const entry = { ...base, product_title: product.title, drafts: [], refused: [] };
    setFresh({ ...entry, state: 'writing' });
    generate.mutate(
      { product_id: product.id, note: note ? note.slice(0, LANDING_PAGE_NOTE_MAX) : undefined },
      {
        onSuccess: (result) => {
          setFresh({
            ...entry,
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
          setFresh({ ...entry, state: 'failed', error: errorMessage(error) });
          toast.error(errorMessage(error));
        },
      },
    );
  }

  return (
    <ActionSheet
      label="Landing pages"
      title="Landing pages"
      description="AdNest writes landing page ideas for your website or one of your products, checked against the same copy rules as your ads. Download a page to put it on your own site."
      open={open}
      onOpenChange={setOpen}
      aiOff={aiOff}
    >
      {allowed === false ? (
        <NotAvailableNote>
          AdNest writes landing page ideas for your website or a product and previews them in a
          temporary sandbox.
        </NotAvailableNote>
      ) : (
        <ChooseProduct writing={generate.isPending || aiOff} onWrite={write} />
      )}
      {saved.error ? <p className="text-destructive">{errorMessage(saved.error)}</p> : null}
      {entries.length > 0 ? (
        <ul className="space-y-6 border-t pt-4">
          {entries.map((entry) => (
            <LandingIdeas key={entry.key} entry={entry} canPreview={canPreview} />
          ))}
        </ul>
      ) : null}
    </ActionSheet>
  );
}

/**
 * The Campaigns page's AI actions, for owners: each opens a sheet with one purpose-built
 * action. There is no open chat: the AI only works through these.
 */
export function CampaignActions() {
  const aiOff = useAiSuggestionStatus().data?.enabled === false;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Analysis aiOff={aiOff} />
      <PlanCampaign aiOff={aiOff} />
      <LandingPages aiOff={aiOff} />
    </div>
  );
}
