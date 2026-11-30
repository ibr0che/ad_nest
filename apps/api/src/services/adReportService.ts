import {
  REPORT_PLATFORMS,
  type AdReportPlatform,
  type AdReportPreview,
  type AdReportsResponse,
  type AdReportUpload,
  type ReportCampaign,
  type ReportPlatform,
  type UploadAdReportInput,
} from '@adnest/shared';
import { badRequest, conflict } from '../lib/errors';
import { requireOrganizationId, requireOrgOwner } from '../lib/orgScope';
import { parseAdReport, sumDays, type ParsedReport } from '../reports/adReportCsv';
import type { Repositories } from '../repositories/types';
import type { AuthUser } from '../types/auth';

const UPLOADS_SHOWN = 10;
const PERIOD_DAYS = 30;
const DAY_MS = 86_400_000;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Figures from Meta and TikTok reports an owner uploads. Read-only figures: nothing here can
 * change anything on those platforms, and they never reach the change policy, approvals or
 * Autopilot (those work on Google Ads campaigns only).
 */
export function createAdReportService(
  repos: Pick<Repositories, 'adReports' | 'auditLog'>,
  { now = Date.now }: { now?: () => number } = {},
) {
  /** Reads the report and checks it fits what is stored. Throws a 400/409 with the reason. */
  async function read(organizationId: string, input: UploadAdReportInput): Promise<ParsedReport> {
    const parsed = parseAdReport({
      platform: input.platform,
      csv: input.csv,
      currency: input.currency ?? null,
      today: isoDay(now()),
    });
    if (!parsed.ok) throw badRequest(parsed.problem);
    const stored = await repos.adReports.storedRange(organizationId, input.platform);
    if (stored && stored.currency !== parsed.report.currency) {
      throw conflict(
        `Your earlier reports for this platform are in ${stored.currency}, and this one is in ${parsed.report.currency}. Remove the stored figures first if the ad account changed.`,
      );
    }
    return parsed.report;
  }

  const preview = (platform: ReportPlatform, report: ParsedReport): AdReportPreview => {
    const { rows: _rows, ...rest } = report;
    return { platform, ...rest };
  };

  async function platformSummary(
    organizationId: string,
    platform: ReportPlatform,
  ): Promise<AdReportPlatform> {
    const [stored, uploads] = await Promise.all([
      repos.adReports.storedRange(organizationId, platform),
      repos.adReports.listUploads(organizationId, platform, UPLOADS_SHOWN),
    ]);
    if (!stored) {
      return {
        platform,
        currency: null,
        stored_from: null,
        stored_to: null,
        period: null,
        totals: null,
        campaigns: [],
        uploads,
      };
    }
    // The 30 days ending on the last stored day: an upload is a snapshot, so "the last 30
    // days" from today could be mostly empty.
    const from = isoDay(Date.parse(`${stored.to}T00:00:00Z`) - (PERIOD_DAYS - 1) * DAY_MS);
    const periodFrom = from < stored.from ? stored.from : from;
    const days = await repos.adReports.listDays(organizationId, platform, periodFrom);
    const byCampaign = new Map<string, typeof days>();
    for (const day of days) {
      const list = byCampaign.get(day.campaign_name) ?? [];
      list.push(day);
      byCampaign.set(day.campaign_name, list);
    }
    const campaigns: ReportCampaign[] = [...byCampaign.entries()]
      .map(([name, list]) => ({ name, ...sumDays(list) }))
      .sort((a, b) => b.cost_micros - a.cost_micros || a.name.localeCompare(b.name));
    return {
      platform,
      currency: stored.currency,
      stored_from: stored.from,
      stored_to: stored.to,
      period: { from: periodFrom, to: stored.to },
      totals: sumDays(days),
      campaigns,
      uploads,
    };
  }

  return {
    /** What AdNest would read from the report, without saving it. Owners only. */
    async preview(actor: AuthUser, input: UploadAdReportInput): Promise<AdReportPreview> {
      const organizationId = requireOrgOwner(actor);
      return preview(input.platform, await read(organizationId, input));
    },

    /**
     * Saves the report: the platform's stored days in its date range become the report's.
     * Owners only; audit-logged with the file name, dates and counts (not the figures).
     */
    async upload(
      actor: AuthUser,
      input: UploadAdReportInput,
    ): Promise<{ upload: AdReportUpload; preview: AdReportPreview }> {
      const organizationId = requireOrgOwner(actor);
      const report = await read(organizationId, input);
      const upload = await repos.adReports.replace(
        organizationId,
        {
          platform: input.platform,
          file_name: input.file_name,
          currency: report.currency,
          date_from: report.date_from,
          date_to: report.date_to,
          campaigns: report.campaigns,
          days: report.days,
          conversion_column: report.conversion_column,
          uploaded_by: actor.id,
        },
        report.rows,
      );
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ad_report.uploaded',
        target_type: 'ad_report',
        target_id: upload.id,
        metadata: {
          platform: input.platform,
          file_name: input.file_name,
          date_from: report.date_from,
          date_to: report.date_to,
          campaigns: report.campaigns,
          days: report.days,
          skipped: report.skipped_count,
        },
      });
      return { upload, preview: preview(input.platform, report) };
    },

    /** Every platform's stored figures and latest uploads. Any member. */
    async list(user: AuthUser): Promise<AdReportsResponse> {
      const organizationId = requireOrganizationId(user);
      return {
        platforms: await Promise.all(
          REPORT_PLATFORMS.map((platform) => platformSummary(organizationId, platform)),
        ),
      };
    },

    /**
     * The platforms with stored figures, for the AI's context: the same 30-day summary the
     * Connections card shows. Platforms with nothing uploaded are left out.
     */
    async forAi(organizationId: string): Promise<AdReportPlatform[]> {
      const platforms = await Promise.all(
        REPORT_PLATFORMS.map((platform) => platformSummary(organizationId, platform)),
      );
      return platforms.filter((platform) => platform.currency !== null);
    },

    /** Removes a platform's stored figures and uploads. Owners only; audit-logged. */
    async remove(actor: AuthUser, platform: ReportPlatform): Promise<void> {
      const organizationId = requireOrgOwner(actor);
      await repos.adReports.deletePlatform(organizationId, platform);
      await repos.auditLog.insert({
        organization_id: organizationId,
        actor_id: actor.id,
        action: 'ad_report.removed',
        target_type: 'ad_report',
        target_id: null,
        metadata: { platform },
      });
    },
  };
}

export type AdReportService = ReturnType<typeof createAdReportService>;
