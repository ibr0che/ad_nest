import type { ApprovalOtherPlatforms, ReportPlatform } from '@adnest/shared';

/** One uploaded platform as the check needs it: its campaign names. */
export type UploadedReportRef = { platform: ReportPlatform; campaignNames: string[] };

const PLATFORM_WORDS: Record<ReportPlatform, RegExp> = {
  meta_ads: /\b(meta|facebook|instagram)\b/i,
  tiktok_ads: /\btik\s?-?tok\b/i,
};

/** Shorter names ("Ads", "US") would match ordinary words. */
const MIN_NAME_LENGTH = 4;
const MAX_STEP_LENGTH = 300;

/** The uploaded platforms a piece of text names, by platform word or campaign name. */
export function platformsNamed(
  text: string,
  reports: readonly UploadedReportRef[],
): ReportPlatform[] {
  const lower = text.toLowerCase();
  return reports
    .filter(
      (report) =>
        PLATFORM_WORDS[report.platform].test(text) ||
        report.campaignNames.some(
          (name) => name.trim().length >= MIN_NAME_LENGTH && lower.includes(name.toLowerCase()),
        ),
    )
    .map((report) => report.platform);
}

/**
 * Whether an AI proposal leans on uploaded Meta / TikTok figures, worked out by code from its
 * reason and the step the model gave: null when it does not (or nothing is uploaded). Pure.
 * The model's step is kept only when it is a usable length; a step alone (with no platform
 * named) still marks the proposal, against every uploaded platform.
 */
export function otherPlatformsFor(
  reason: string,
  step: string | null | undefined,
  reports: readonly UploadedReportRef[],
): ApprovalOtherPlatforms | null {
  if (reports.length === 0) return null;
  const trimmed = step?.trim() ?? '';
  const ownerStep = trimmed.length > 0 && trimmed.length <= MAX_STEP_LENGTH ? trimmed : null;
  const named = new Set(platformsNamed(`${reason}\n${ownerStep ?? ''}`, reports));
  if (named.size === 0 && ownerStep === null) return null;
  const platforms = reports
    .map((report) => report.platform)
    .filter((platform) => named.size === 0 || named.has(platform));
  return { platforms, owner_step: ownerStep };
}
