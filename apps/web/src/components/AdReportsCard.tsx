import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  MAX_REPORT_CHARS,
  REPORT_PLATFORM_LABELS,
  REPORT_PLATFORMS,
  type AdReportPlatform,
  type AdReportPreview,
  type ReportPlatform,
  type ReportTotals,
} from '@adnest/shared';
import { FormError } from '@/components/FormField';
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
import { CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { VividCard } from '@/components/VividCard';
import {
  useAdReports,
  usePreviewAdReport,
  useRemoveAdReports,
  useUploadAdReport,
} from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';
import { formatMoney } from '@/lib/money';

const ACCENT: Record<ReportPlatform, string> = {
  meta_ads: 'bg-gradient-to-r from-chart-1 via-primary to-chart-2',
  tiktok_ads: 'bg-gradient-to-r from-chart-4 via-chart-3 to-accent',
};

/** How to export a report split by day, in each platform's ads manager. */
const HOW_TO: Record<ReportPlatform, string[]> = {
  meta_ads: [
    'In Meta Ads Manager, open the Campaigns tab and pick the date range.',
    'Choose Breakdown → By time → Day.',
    'Show the campaign name, amount spent, impressions, clicks and results columns.',
    'Choose Reports → Export table data → CSV.',
  ],
  tiktok_ads: [
    'In TikTok Ads Manager, open Analytics and create a custom report.',
    'Add the dimensions Campaign and Day.',
    'Add the metrics cost, impressions, clicks and conversions.',
    'Pick the date range and export it as CSV.',
  ],
};

const FROM_REPORT = 'report';
const CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'JPY',
  'INR',
];

/** A yyyy-mm-dd day as written on the page, without moving it to another time zone. */
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const formatDay = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`));

const count = (n: number | null) => (n === null ? 'Unknown' : n.toLocaleString());

function Totals({
  totals,
  currency,
  conversionLabel,
}: {
  totals: ReportTotals;
  currency: string;
  conversionLabel: string;
}) {
  const items = [
    ['Spend', formatMoney(totals.cost_micros, currency)],
    ['Clicks', count(totals.clicks)],
    [conversionLabel, count(totals.conversions)],
    [
      'Conversion value',
      totals.conversion_value_micros === null
        ? 'Unknown'
        : formatMoney(totals.conversion_value_micros, currency),
    ],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-lg bg-muted/40 p-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function PreviewSummary({ preview }: { preview: AdReportPreview }) {
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="font-medium">
        {preview.campaigns} campaign{preview.campaigns === 1 ? '' : 's'},{' '}
        {formatDay(preview.date_from)} to {formatDay(preview.date_to)}, in {preview.currency}
      </p>
      <Totals
        totals={preview.totals}
        currency={preview.currency}
        conversionLabel={preview.conversion_column ?? 'Conversions'}
      />
      {preview.skipped_count > 0 ? (
        <div className="text-sm">
          <p className="font-medium">
            {preview.skipped_count} row{preview.skipped_count === 1 ? '' : 's'} left out:
          </p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {preview.skipped.map(({ line, reason }) => (
              <li key={line}>
                Line {line}: {reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Saving replaces any stored figures for these dates.
      </p>
    </div>
  );
}

function UploadForm({ platform, onDone }: { platform: ReportPlatform; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [currency, setCurrency] = useState(FROM_REPORT);
  const [problem, setProblem] = useState<string | null>(null);
  const previewReport = usePreviewAdReport();
  const uploadReport = useUploadAdReport();
  const body = file
    ? {
        platform,
        file_name: file.name.slice(0, 255),
        csv: file.csv,
        currency: currency === FROM_REPORT ? null : currency,
      }
    : null;

  async function choose(chosen: File | undefined) {
    previewReport.reset();
    setProblem(null);
    setFile(null);
    if (!chosen) return;
    const csv = await chosen.text();
    if (csv.length > MAX_REPORT_CHARS) {
      setProblem('The file is too large. Export a shorter date range.');
      return;
    }
    setFile({ name: chosen.name, csv });
  }

  function preview() {
    if (!body) return;
    setProblem(null);
    previewReport.mutate(body, { onError: (error) => setProblem(errorMessage(error)) });
  }

  function save() {
    if (!body) return;
    uploadReport.mutate(body, {
      onSuccess: ({ upload }) => {
        toast.success(
          `${upload.campaigns} campaign${upload.campaigns === 1 ? '' : 's'} saved from ${upload.file_name}`,
        );
        onDone();
      },
      onError: (error) => setProblem(errorMessage(error)),
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed p-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">Report file (CSV)</span>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="block text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5"
            onChange={(event) => void choose(event.target.files?.[0])}
          />
        </label>
        <div className="space-y-1 text-sm">
          <span className="block font-medium">Currency</span>
          <Select
            value={currency}
            onValueChange={(value) => {
              setCurrency(value);
              previewReport.reset();
            }}
          >
            <SelectTrigger className="w-44" aria-label="Currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FROM_REPORT}>From the report</SelectItem>
              {CURRENCIES.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {problem ? <FormError message={problem} /> : null}
      {previewReport.data ? <PreviewSummary preview={previewReport.data} /> : null}
      <div className="flex flex-wrap gap-2">
        {previewReport.data ? (
          <Button size="sm" disabled={uploadReport.isPending} onClick={save}>
            {uploadReport.isPending ? 'Saving…' : 'Save these figures'}
          </Button>
        ) : (
          <Button size="sm" disabled={!file || previewReport.isPending} onClick={preview}>
            {previewReport.isPending ? 'Reading…' : 'Check the report'}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function PlatformCard({ data, isOwner }: { data: AdReportPlatform; isOwner: boolean }) {
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useRemoveAdReports();
  const name = REPORT_PLATFORM_LABELS[data.platform];
  const latest = data.uploads[0];
  // The newest upload that had a conversions column names it, e.g. "Results".
  const conversionLabel =
    data.uploads.find((upload) => upload.conversion_column)?.conversion_column ?? 'Conversions';

  function confirmRemove() {
    remove.mutate(data.platform, {
      onSuccess: () => toast.success(`${name} figures removed`),
      onError: (error) => toast.error(errorMessage(error)),
      onSettled: () => setConfirming(false),
    });
  }

  return (
    <VividCard gradientClassName={ACCENT[data.platform]} className="flex h-full flex-col">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-lg">{name}</CardTitle>
          <Badge variant="secondary">{data.totals ? 'From reports' : 'No report yet'}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        {data.totals && data.period && data.currency ? (
          <>
            <p className="text-sm">
              {formatDay(data.period.from)} to {formatDay(data.period.to)}, the last 30 days of the
              uploaded reports
            </p>
            <Totals
              totals={data.totals}
              currency={data.currency}
              conversionLabel={conversionLabel}
            />
            {data.campaigns.length > 0 ? (
              <ul className="space-y-1 text-sm">
                {data.campaigns.slice(0, 5).map((campaign) => (
                  <li key={campaign.name} className="flex justify-between gap-3">
                    <span className="truncate">{campaign.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatMoney(campaign.cost_micros, data.currency!)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {latest ? (
              <p className="text-sm text-muted-foreground">
                Last upload: {latest.file_name}, {formatDateTime(latest.uploaded_at)}.
              </p>
            ) : null}
          </>
        ) : (
          <div className="space-y-2 text-sm">
            <p>No report uploaded yet. To export one split by day:</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              {HOW_TO[data.platform].map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          Read-only: AdNest shows these figures but cannot change anything in your {name} ads.
        </p>
        {isOwner ? (
          uploading ? (
            <UploadForm platform={data.platform} onDone={() => setUploading(false)} />
          ) : (
            <div className="mt-auto flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setUploading(true)}>
                Upload report
              </Button>
              {data.totals ? (
                <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
                  Remove figures
                </Button>
              ) : null}
            </div>
          )
        ) : null}
      </CardContent>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the {name} figures?</AlertDialogTitle>
            <AlertDialogDescription>
              AdNest deletes every figure and upload record it has for {name}. Your ads are not
              affected. You can upload a report again at any time.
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
              {remove.isPending ? 'Removing…' : 'Remove figures'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </VividCard>
  );
}

/** Meta and TikTok figures from uploaded reports, one card per platform. */
export function AdReportsSection({ isOwner }: { isOwner: boolean }) {
  const reports = useAdReports();
  return (
    <DataState query={reports} loadingRows={2}>
      {({ platforms }) => (
        <div className="grid gap-4 lg:grid-cols-2">
          {REPORT_PLATFORMS.map((platform) => {
            const data = platforms.find((p) => p.platform === platform);
            return data ? <PlatformCard key={platform} data={data} isOwner={isOwner} /> : null;
          })}
        </div>
      )}
    </DataState>
  );
}
