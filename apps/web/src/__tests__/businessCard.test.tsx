import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusinessSummary } from '@adnest/shared';
import { BusinessSummaryCard } from '@/components/BusinessSummaryCard';
import type * as ApiModule from '@/lib/api';

const getBusiness = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return { ...actual, api: { ...actual.api, org: { ...actual.api.org, getBusiness } } };
});

const summary = (overrides: Partial<BusinessSummary> = {}): BusinessSummary => ({
  period: { from: '2026-10-30', to: '2026-11-28', days: 30 },
  has_store: true,
  currency: 'USD',
  orders: 12,
  units_sold: 30,
  product_sales_micros: 600_000_000,
  refunded_micros: 0,
  sales_without_cost_micros: 0,
  cost_of_goods_micros: 250_000_000,
  estimated_contribution_micros: 350_000_000,
  ad_spend_micros: 400_000_000,
  ad_currency: 'USD',
  estimated_contribution_after_ads_micros: -50_000_000,
  unknown_because: null,
  products: [
    {
      product_id: 'p1',
      title: 'AirFlex Hoodie',
      units_sold: 20,
      sales_micros: 410_000_000,
      cost_micros: 160_000_000,
      contribution_micros: 250_000_000,
      margin_pct: 62.5,
      inventory: 12,
      days_of_stock: 18,
      ad_spend_micros: null,
      contribution_after_ads_micros: null,
    },
  ],
  advertised_products: [],
  unlinked_product_ad_spend_micros: null,
  product_links: [],
  stock_alerts: [
    {
      product_id: 'p2',
      product_title: 'Espresso Maker',
      variant_title: 'Black',
      sku: 'ESP-B',
      inventory: 3,
      units_sold: 10,
      days_of_stock: 9,
      level: 'low',
    },
    {
      product_id: 'p3',
      product_title: 'Travel Mug',
      variant_title: 'Default Title',
      sku: 'MUG',
      inventory: 0,
      units_sold: 4,
      days_of_stock: 0,
      level: 'out',
    },
  ],
  ...overrides,
});

const show = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <BusinessSummaryCard />
      </QueryClientProvider>
    </MemoryRouter>,
  );

beforeEach(() => getBusiness.mockReset());

describe('the business card on the Overview', () => {
  it('shows sales, costs, ad spend and contribution after ads, and says it is an estimate', async () => {
    getBusiness.mockResolvedValue(summary());
    show();

    expect(await screen.findByText('Estimated contribution after ads')).toBeInTheDocument();
    expect(screen.getByText('$600.00')).toBeInTheDocument();
    expect(screen.getByText('$250.00')).toBeInTheDocument();
    expect(screen.getByText('$400.00')).toBeInTheDocument();
    expect(screen.getByText('-$50.00')).toBeInTheDocument();
    expect(screen.getByText(/An estimate, not profit/)).toBeInTheDocument();
    expect(screen.getByText('12 orders, 30 items')).toBeInTheDocument();
  });

  it('draws where the sales money went only when the parts add up to the sales', async () => {
    getBusiness.mockResolvedValue(
      summary({
        ad_spend_micros: 100_000_000,
        estimated_contribution_after_ads_micros: 250_000_000,
      }),
    );
    show();

    const bar = await screen.findByRole('img', { name: /^Product sales:/ });
    expect(bar).toHaveAccessibleName(
      'Product sales: Cost of goods $250.00 (42%), Ad spend $100.00 (17%), Estimated contribution after ads $250.00 (42%)',
    );
  });

  it('draws no split when ads cost more than was left', async () => {
    getBusiness.mockResolvedValue(summary());
    show();

    await screen.findByText('Estimated contribution after ads');
    expect(screen.queryByRole('img', { name: /^Product sales:/ })).toBeNull();
  });

  it('lists what is running low and what has sold out', async () => {
    getBusiness.mockResolvedValue(summary());
    show();

    expect(await screen.findByText('Espresso Maker')).toBeInTheDocument();
    expect(screen.getByText('3 left · about 9 days')).toBeInTheDocument();
    expect(screen.getByText('Sold out')).toBeInTheDocument();
    expect(screen.getByText('62.5% kept after cost of goods')).toBeInTheDocument();
  });

  it('shows unknown figures as unknown, with the reason', async () => {
    getBusiness.mockResolvedValue(
      summary({
        cost_of_goods_micros: null,
        estimated_contribution_micros: null,
        estimated_contribution_after_ads_micros: null,
        unknown_because: 'Some items sold have no cost entered in Shopify.',
        products: [],
        stock_alerts: [],
      }),
    );
    show();

    expect(await screen.findByText('Estimated contribution')).toBeInTheDocument();
    expect(screen.getAllByText('Unknown')).toHaveLength(2);
    expect(
      screen.getByText(
        /Some figures are unknown: Some items sold have no cost entered in Shopify\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Nothing that is selling is about to run out.')).toBeInTheDocument();
  });

  it('shows which ads lead to which products, with how sure AdNest is', async () => {
    getBusiness.mockResolvedValue(
      summary({
        advertised_products: [
          {
            ...summary().products[0]!,
            ad_spend_micros: 120_000_000,
            contribution_after_ads_micros: 130_000_000,
          },
        ],
        unlinked_product_ad_spend_micros: 15_000_000,
        product_links: [
          {
            campaign_id: 'c1',
            campaign_name: 'Shopping - all',
            product_id: 'p1',
            product_title: 'AirFlex Hoodie',
            confidence: 'confirmed',
            evidence: ['Google reported spend on this product.'],
          },
          {
            campaign_id: 'c2',
            campaign_name: 'Mugs search',
            product_id: 'p3',
            product_title: 'Travel Mug',
            confidence: 'uncertain',
            evidence: ['The campaign name contains this product title.'],
          },
        ],
      }),
    );
    show();

    expect(await screen.findByText('Shopping - all → AirFlex Hoodie')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.getByText('Looks related')).toBeInTheDocument();
    expect(
      screen.getByText('$120.00 spent on it, $130.00 estimated contribution after ads'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/\$15\.00 of product ad spend could not be linked/),
    ).toBeInTheDocument();
  });

  it('points to Connections when no store is connected', async () => {
    getBusiness.mockResolvedValue(summary({ has_store: false }));
    show();

    expect(await screen.findByRole('link', { name: 'Connect Shopify' })).toHaveAttribute(
      'href',
      '/settings/connections',
    );
  });
});
