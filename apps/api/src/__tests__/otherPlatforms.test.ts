import { describe, expect, it } from 'vitest';
import { otherPlatformsFor, platformsNamed } from '../ai/otherPlatforms';

const REPORTS = [
  { platform: 'meta_ads' as const, campaignNames: ['Gift Cards - Holiday', 'Ads'] },
  { platform: 'tiktok_ads' as const, campaignNames: ['TT_Spark_Ads_Beginners'] },
];

describe('which uploaded platforms an AI reason leans on', () => {
  it('finds platform words and campaign names, but not short names or parts of words', () => {
    expect(platformsNamed('TikTok costs $33.88 per sale', REPORTS)).toEqual(['tiktok_ads']);
    expect(platformsNamed('Facebook and Instagram are dearer', REPORTS)).toEqual(['meta_ads']);
    expect(platformsNamed('gift cards - holiday spends a lot', REPORTS)).toEqual(['meta_ads']);
    expect(platformsNamed('Lower TT_Spark_Ads_Beginners', REPORTS)).toEqual(['tiktok_ads']);
    // "Ads" is too short to count as a name; "metadata" is not "Meta".
    expect(platformsNamed('Search ads use metadata', REPORTS)).toEqual([]);
  });

  it('marks nothing when the reason names neither, or when nothing is uploaded', () => {
    expect(otherPlatformsFor('Cost per conversion is $6.38.', null, REPORTS)).toBeNull();
    expect(otherPlatformsFor('TikTok is dearer.', 'Lower TikTok spend.', [])).toBeNull();
  });

  it('keeps the owner’s step, and marks every platform when the step names none', () => {
    expect(otherPlatformsFor('TikTok is dearer.', ' Lower it by $10. ', REPORTS)).toEqual({
      platforms: ['tiktok_ads'],
      owner_step: 'Lower it by $10.',
    });
    expect(
      otherPlatformsFor('Google is cheaper.', 'Spend a little less elsewhere.', REPORTS),
    ).toEqual({
      platforms: ['meta_ads', 'tiktok_ads'],
      owner_step: 'Spend a little less elsewhere.',
    });
  });

  it('drops a step that is too long, so a budget raise without one is refused', () => {
    expect(otherPlatformsFor('Meta is dearer.', 'x'.repeat(301), REPORTS)).toEqual({
      platforms: ['meta_ads'],
      owner_step: null,
    });
  });
});
