import { CreditCardIcon, SmartphoneIcon } from '@/components/icons';
import type { ConnectionProvider } from '@adnest/shared';
import googleSignIn1x from '@/assets/google-signin-light-1x.png';
import googleSignIn2x from '@/assets/google-signin-light-2x.png';
import googleSignIn3x from '@/assets/google-signin-light-3x.png';
import googleAds from '@/assets/google-ads.svg';
import meta from '@/assets/meta.svg';
import shopifyBag from '@/assets/shopify-bag.svg';
import zapier from '@/assets/zapier.svg';
import { cn } from '@/lib/utils';

/**
 * The logos of the services AdNest works with. Showing all four is the owner's decision
 * (2026-12-12), taken knowing that Google and Meta restrict the use of theirs.
 *
 * - Shopify: the official full-colour Shopping Bag, `assets/shopify-bag.svg`, from
 *   shopify.com/brand-assets (2026-11-27), unchanged. Shopify asks that it link to
 *   www.shopify.com.
 * - Google Ads, Meta, Zapier: `assets/google-ads.svg`, `meta.svg`, `zapier.svg`. The shapes
 *   are those of the Simple Icons set (through react-icons), filled with each company's own
 *   colours; they are not files the companies supplied. To use a supplied file, replace the
 *   asset.
 * - Google's "Sign in with Google" button: `assets/google-signin-light-*.png`, from
 *   developers.google.com/identity/branding-guidelines (2026-11-27), unchanged.
 * - TikTok and Stripe have no logo here: a plain icon.
 */
const LOGOS = { google_ads: googleAds, meta_ads: meta, shopify: shopifyBag, zapier };
export type Brand = keyof typeof LOGOS;

/** White in both modes: the logos are made for a light background. */
const TILE =
  'flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white';

/** A service's logo on a white tile. Decorative: its name is always written beside it. */
export function BrandTile({ brand, className }: { brand: Brand; className?: string }) {
  return (
    <span className={cn(TILE, className)}>
      <img
        src={LOGOS[brand]}
        alt=""
        className={brand === 'zapier' ? 'size-full' : 'size-[62%] object-contain'}
      />
    </span>
  );
}

/** The mark at the top of a connection's card: its logo, or a plain icon for TikTok and Stripe. */
export function ProviderLogo({ provider }: { provider: ConnectionProvider }) {
  if (provider === 'tiktok_ads' || provider === 'stripe') {
    const Icon = provider === 'stripe' ? CreditCardIcon : SmartphoneIcon;
    return (
      <span className="icon-chip flex size-12 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-7" aria-hidden />
      </span>
    );
  }
  if (provider === 'shopify') {
    return (
      <a
        href="https://www.shopify.com"
        target="_blank"
        rel="noreferrer"
        aria-label="Shopify website (opens in a new tab)"
        className="rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <BrandTile brand="shopify" />
      </a>
    );
  }
  return <BrandTile brand={provider} />;
}

/**
 * Google's own "Sign in with Google" button, as the image Google supplies. The image is not
 * restyled: only its opacity changes, on hover and when it cannot be pressed.
 */
export function GoogleSignInButton({
  label,
  disabled,
  onClick,
}: {
  /** The button's name for screen readers. It must begin with the words on the image. */
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="shrink-0 rounded-full transition-opacity hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <img
        src={googleSignIn1x}
        srcSet={`${googleSignIn1x} 1x, ${googleSignIn2x} 2x, ${googleSignIn3x} 3x`}
        width={180}
        height={40}
        alt=""
        className="block"
      />
    </button>
  );
}
