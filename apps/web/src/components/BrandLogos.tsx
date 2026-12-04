import { MegaphoneIcon, SmartphoneIcon } from '@/components/icons';
import type { ConnectionProvider } from '@adnest/shared';
import googleSignIn1x from '@/assets/google-signin-light-1x.png';
import googleSignIn2x from '@/assets/google-signin-light-2x.png';
import googleSignIn3x from '@/assets/google-signin-light-3x.png';
import shopifyBag from '@/assets/shopify-bag.svg';
import { cn } from '@/lib/utils';

/**
 * The brand artwork of the two services AdNest connects to. Only official files are used,
 * unchanged, and only where each company's rules allow.
 *
 * - Shopify: the official full-colour Shopping Bag, `assets/shopify-bag.svg`, from
 *   shopify.com/brand-assets (2026-11-27). Shopify's rules: do not alter or recolour it,
 *   keep clear space around it, and link it to www.shopify.com.
 * - Google: the official "Sign in with Google" button, `assets/google-signin-light-*.png`,
 *   from the sign-in assets on developers.google.com/identity/branding-guidelines
 *   (2026-11-27). Google allows its "G" on the button that sends someone to Google to sign
 *   in, which is what connecting Google Ads does. It is not used anywhere else.
 * - Google Ads has no logo here. Google's product logos are behind an application to its
 *   Partner Marketing Hub; until the official file is in hand the card shows a plain icon.
 *   Do not draw a look-alike.
 * - TikTok has no logo here either (no official file in hand): a plain icon.
 */

/** Shopify's official Shopping Bag, shown as an image so the file is used exactly as given. */
function ShopifyLogo({ className }: { className?: string }) {
  return <img src={shopifyBag} alt="" className={cn('object-contain', className)} />;
}

const TILE =
  'flex size-12 shrink-0 items-center justify-center rounded-xl shadow-xs transition-transform duration-300 group-hover:scale-105 motion-reduce:transform-none motion-reduce:transition-none';

/** The mark at the top of a connection's card: Shopify's logo, or a plain icon for Google Ads. */
export function ProviderLogo({
  provider,
  className,
}: {
  provider: ConnectionProvider;
  className?: string;
}) {
  if (provider === 'shopify') {
    // White in both themes: the logo is made for a light background. Shopify asks that it
    // link to its homepage wherever it is shown on a web page.
    return (
      <a
        href="https://www.shopify.com"
        target="_blank"
        rel="noreferrer"
        aria-label="Shopify website (opens in a new tab)"
        className={cn(
          TILE,
          'bg-white ring-1 ring-black/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          className,
        )}
      >
        <ShopifyLogo className="size-8" />
      </a>
    );
  }
  return (
    <span className={cn(TILE, 'bg-primary/15 text-primary', className)}>
      {provider === 'tiktok_ads' ? (
        <SmartphoneIcon className="size-6" aria-hidden />
      ) : (
        <MegaphoneIcon className="size-6" aria-hidden />
      )}
    </span>
  );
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
