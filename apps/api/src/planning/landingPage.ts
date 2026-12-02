/*
 * Where new ads lead when the account's own ads do not say. Pure: no I/O. Only addresses
 * AdNest knows from the business itself (its store and its profile); never one a model wrote.
 */

/** The store's own address at Shopify, e.g. my-shop.myshopify.com; anything else is refused. */
const SHOP_HOST = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** The store's home page, built from its address; null without a store. */
export function storeHomeUrl(shop: string | null | undefined): string | null {
  return shop && SHOP_HOST.test(shop) ? `https://${shop}` : null;
}

/** A product's page in the store, built from the store's address and the product's handle. */
export function storeProductUrl(
  shop: string | null | undefined,
  handle: string | null | undefined,
): string | null {
  const home = storeHomeUrl(shop);
  return home && handle ? `${home}/products/${encodeURIComponent(handle)}` : null;
}

/**
 * The page for ads when no ad of the campaign shows one: the product's own page (the store's
 * address for it, else one built from the store's address), then the website in the business
 * profile, then the store's home page. `built` says AdNest made the address up from the store's
 * address, so the owner should check it opens.
 */
export function fallbackLandingPage(input: {
  /** The product's page as the store gives it; null when it is not on the online store. */
  productUrl?: string | null;
  productHandle?: string | null;
  website: string | null;
  shop: string | null | undefined;
}): { url: string | null; built: boolean } {
  if (input.productUrl) return { url: input.productUrl, built: false };
  const productPage = storeProductUrl(input.shop, input.productHandle);
  if (productPage) return { url: productPage, built: true };
  if (input.website) return { url: input.website, built: false };
  const home = storeHomeUrl(input.shop);
  return { url: home, built: home !== null };
}
