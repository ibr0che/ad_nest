import type { AuditFinding } from '@adnest/shared';
import {
  ArrowRightIcon,
  ChevronDown,
  CircleAlert,
  Sparkles,
  TriangleAlert,
} from '@/components/icons';
import { useState } from 'react';
import { Link } from 'react-router';
import { DataState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAccountAudit } from '@/hooks/queries';
import { formatMoney } from '@/lib/money';

const REVIEW_PATH: Record<AuditFinding['review'], string> = {
  campaigns: '/app/campaigns',
  products: '/app/campaigns',
  ideas: '/app/campaigns',
  approvals: '/app/campaigns?view=waiting',
  connections: '/settings/connections',
  settings: '/settings/business',
};

/** High impact red, worth a look amber, good to know green (an opportunity is green too). */
const SEVERITY_BADGE: Record<AuditFinding['severity'], 'destructive' | 'warning' | 'success'> = {
  high: 'destructive',
  medium: 'warning',
  low: 'success',
};

const SEVERITY_LABEL: Record<AuditFinding['severity'], string> = {
  high: 'High impact',
  medium: 'Worth a look',
  low: 'Good to know',
};

function FindingIcon({ finding }: { finding: AuditFinding }) {
  if (finding.opportunity) {
    return <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Opportunity" />;
  }
  if (finding.severity === 'high') {
    return (
      <TriangleAlert className="warning-icon mt-0.5 size-4 shrink-0" aria-label="High impact" />
    );
  }
  return <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/** One finding: plain words first, the figures behind it on request. */
function Finding({ finding }: { finding: AuditFinding }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <FindingIcon finding={finding} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{finding.title}</p>
        <p className="text-xs text-muted-foreground">{finding.detail}</p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Badge variant={finding.opportunity ? 'success' : SEVERITY_BADGE[finding.severity]}>
            {finding.opportunity ? 'Opportunity' : SEVERITY_LABEL[finding.severity]}
          </Badge>
          {finding.amount_micros !== null && finding.currency ? (
            <span className="text-xs text-muted-foreground">
              {formatMoney(finding.amount_micros, finding.currency)} over 30 days
            </span>
          ) : null}
          {finding.evidence.length > 0 ? (
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline hover:text-foreground"
            >
              Details
              <ChevronDown
                className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          ) : null}
        </div>
        {open ? (
          <dl className="mt-1 divide-y rounded-lg border px-3 text-xs">
            {finding.evidence.map((row, index) => (
              <div key={`${row.label}-${index}`} className="flex justify-between gap-4 py-1.5">
                <dt className="min-w-0 truncate text-muted-foreground">{row.label}</dt>
                <dd className="shrink-0 font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <Link
        to={REVIEW_PATH[finding.review]}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-foreground/5"
      >
        Review
        <ArrowRightIcon className="size-3.5" aria-hidden />
      </Link>
    </li>
  );
}

/**
 * The account audit: what most affects the business in the Google Ads account, worked out by
 * AdNest from its synced copies, most important first. Shown only with Google Ads connected.
 */
export function AccountAuditCard() {
  const audit = useAccountAudit();
  return (
    <DataState query={audit} loadingRows={3}>
      {(data) =>
        data.has_google_ads ? (
          <Card className="mt-4 p-5">
            <CardHeader className="px-0 pt-0">
              <CardTitle>Account audit</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 px-0">
              {data.findings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nothing stands out in your Google Ads account over the last 30 days.
                </p>
              ) : (
                <ul className="divide-y">
                  {data.findings.map((finding, index) => (
                    <Finding key={`${finding.kind}-${index}`} finding={finding} />
                  ))}
                </ul>
              )}
              {data.total > data.findings.length ? (
                <p className="text-xs text-muted-foreground">
                  The {data.findings.length} most important of {data.total} findings.
                </p>
              ) : null}
              {data.data_note ? (
                <p className="text-xs text-muted-foreground">{data.data_note}</p>
              ) : null}
            </CardContent>
          </Card>
        ) : null
      }
    </DataState>
  );
}
