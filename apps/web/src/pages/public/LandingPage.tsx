import type { ReactNode } from 'react';
import {
  BotIcon,
  CircleCheckIcon,
  ClipboardCheckIcon,
  LightbulbIcon,
  PauseCircleIcon,
  PlugIcon,
  ScrollTextIcon,
  SearchCheckIcon,
  ShieldCheckIcon,
  StoreIcon,
  WandSparklesIcon,
} from '@/components/icons';
import { Link } from 'react-router';
import { GrowBar } from '@/components/GrowBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { usePageTitle } from '@/hooks/usePageTitle';
import { SITE_NAME } from '@/lib/site';

/*
 * Everything this page says must be true of what is built today (see CLAUDE.md, "Features").
 * This page talks about Google Ads only.
 */

const STEPS = [
  {
    icon: PlugIcon,
    title: 'Connect',
    text: 'Link your Google Ads account and your online store. Campaigns, spend, products, stock and orders come together in one place.',
  },
  {
    icon: SearchCheckIcon,
    title: 'See what matters',
    text: `${SITE_NAME} checks your account and lists what needs your attention first: tracking that is not working, spend with no results, products running out.`,
  },
  {
    icon: LightbulbIcon,
    title: 'Get recommendations',
    text: 'AdNest reviews every campaign, shows the figures behind what it sees, and recommends specific changes.',
  },
  {
    icon: CircleCheckIcon,
    title: 'Approve',
    text: 'Each change waits for your decision with the figures behind it. Only then is it made in Google Ads, and checked afterwards.',
  },
];

const FEATURES = [
  {
    icon: BotIcon,
    title: 'Manages your campaigns',
    text: 'Suggests daily budget changes, pausing and resuming campaigns, and spending less where it earns nothing. Each change waits for your approval.',
  },
  {
    icon: SearchCheckIcon,
    title: 'Manages your keywords',
    text: 'Suggests new keywords, bid changes, pausing keywords that do not sell, and searches to exclude so your ads stop showing for the wrong things.',
  },
  {
    icon: WandSparklesIcon,
    title: 'Creates campaigns',
    text: 'Describe what you want to advertise and get a complete Search campaign built from your real products. Budget and bidding are set from your own figures, and you can edit everything.',
  },
  {
    icon: LightbulbIcon,
    title: 'Creates ads',
    text: 'New ads for a campaign, checked against Google’s rules and free of claims like “best” or “guaranteed” that your business has not stated.',
  },
  {
    icon: StoreIcon,
    title: 'Knows your store',
    text: 'Connect your store and ad spend sits next to sales, cost of goods and stock. When a campaign spends on products that are sold out or losing money, it suggests spending less there.',
  },
  {
    icon: ClipboardCheckIcon,
    title: 'Account check-up',
    text: 'Finds conversion tracking that never records, campaigns that are not running, searches that cost money and never lead to a sale, and budgets above what you planned to spend. Most important first.',
  },
];

const PROMISES = [
  {
    icon: ShieldCheckIcon,
    title: 'The AI suggests. You decide.',
    text: 'AdNest’s AI cannot change anything itself. Every suggestion becomes a request that an owner of the business approves or rejects.',
  },
  {
    icon: CircleCheckIcon,
    title: 'Limits it cannot talk its way past',
    text: `${SITE_NAME}’s own code checks every change before you see it, and again before it is made. A budget change larger than 20% is refused, however the request is worded.`,
  },
  {
    icon: PauseCircleIcon,
    title: 'New things start paused',
    text: 'New ads and campaigns are created paused, so nothing starts spending until you decide to switch it on.',
  },
  {
    icon: ScrollTextIcon,
    title: 'A record of every change',
    text: 'Who proposed what, who approved it and when, and whether Google Ads confirmed the change. The activity log cannot be edited.',
  },
];

const QUESTIONS = [
  {
    question: `Can ${SITE_NAME} spend my money without asking?`,
    answer:
      'Not unless you choose to. Every change is one an owner approved, unless you switch on Autopilot (Pro plan). Autopilot only adjusts daily budgets, only within the percentage and daily spending ceiling you set, at most once a day per campaign. You can switch it off at any time.',
  },
  {
    question: `What can ${SITE_NAME} change?`,
    answer:
      'It can recommend a new daily budget or keyword bid (up to 20% either way), pausing or resuming a campaign or keyword, new keywords, and searches to exclude. It can also propose new campaigns and ads. Those are created only when an owner approves them, and they start paused.',
  },
  {
    question: 'Will it change my store?',
    answer: `No. ${SITE_NAME} only reads your products, stock and orders. It never reads your customers’ details, and landing pages stay as drafts in ${SITE_NAME}.`,
  },
  {
    question: 'What does it see?',
    answer:
      'Your campaigns, keywords, the searches that showed your ads, and their figures; your products’ titles, prices, costs and stock; and the answers you give about your business. It never sees passwords or access tokens.',
  },
  {
    question: 'How do I get started?',
    answer: `Create an account, connect your Google Ads account and your store, and ${SITE_NAME} gives you your first check-up.`,
  },
  {
    question: 'Can I disconnect?',
    answer: `Yes, at any time, on the Connections page. Disconnecting deletes the stored access and ${SITE_NAME}’s copy of your campaigns or products. The access is also withdrawn at Google. To remove the store connection, uninstall the app from your store’s admin.`,
  },
];

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-8 sm:py-20">
      <h2
        id={id}
        className="border-t-2 border-foreground pt-4 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl"
      >
        {title}
      </h2>
      {intro ? <p className="mt-2 max-w-2xl text-pretty text-muted-foreground">{intro}</p> : null}
      <div className="mt-6">{children}</div>
    </section>
  );
}

/** What a suggestion looks like, drawn with made-up figures and labelled as an example. */
function ExampleSuggestion() {
  return (
    <Card className="gap-3 p-5" aria-label="Example of a suggestion">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">Example</Badge>
        <Badge variant="secondary">Stock check</Badge>
      </div>
      <p className="font-heading text-xl font-semibold">
        Change daily budget from $50.00 to $40.00
      </p>
      <p className="text-sm text-muted-foreground">
        Most of what Winter jackets spent in the last 7 days went on two products that have 4 days
        of stock left. Spending less there until they are restocked keeps the budget for what you
        can still sell.
      </p>
      <dl className="flex flex-wrap gap-2 text-sm">
        {[
          ['Spend, last 7 days', '$318.20'],
          ['On low-stock products', '71%'],
          ['Days of stock left', '4'],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-1.5 rounded-md bg-muted px-2 py-1">
            <dt className="text-muted-foreground">{label}:</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Spend on low-stock products</p>
        <GrowBar percent={71} />
      </div>
      <div className="flex gap-2" aria-hidden>
        <span className="rounded-lg border border-transparent bg-success-solid px-3 py-1.5 text-sm font-medium text-on-solid">
          Approve
        </span>
        <span className="rounded-lg border border-destructive/50 px-3 py-1.5 text-sm font-medium text-destructive">
          Reject
        </span>
      </div>
    </Card>
  );
}

/** The first page a visitor sees. Someone already signed in never reaches it. */
export function LandingPage() {
  usePageTitle('AI-assisted Google Ads for small businesses');

  return (
    <>
      <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 py-14 sm:px-8 sm:py-20 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <h1 className="text-5xl leading-[1.02] font-semibold tracking-[-0.045em] text-balance sm:text-7xl">
            Let AI manage your Google Ads, with your approval on every change
          </h1>
          <p className="mt-5 max-w-xl text-lg text-pretty text-muted-foreground">
            Connect your Google Ads account and your online store. {SITE_NAME}’s AI manages your
            campaigns and keywords, creates new campaigns and ads, and explains every suggestion.
            Nothing changes in Google Ads until you approve it.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/signup">Get started</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
          <p className="mt-6 max-w-xl text-sm text-muted-foreground">
            For owners of small online shops that advertise on Google.
          </p>
        </div>
        <ExampleSuggestion />
      </section>

      <div className="border-y bg-card">
        <Section id="how-heading" title="How it works">
          <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(({ icon: Icon, title, text }, index) => (
              <li key={title}>
                <span className="icon-chip mb-4 flex size-10 items-center justify-center rounded-lg">
                  <Icon className="size-5" aria-hidden />
                </span>
                <h3 className="text-base font-semibold">
                  {index + 1}. {title}
                </h3>
                <p className="mt-1 text-sm text-pretty text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      <Section
        id="features-heading"
        title="What the AI does for your Google Ads"
        intro="Campaigns, keywords, ads and the details behind them, explained in plain words."
      >
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Card className="h-full gap-2 p-5">
                <span className="icon-chip mb-2 flex size-10 items-center justify-center rounded-lg">
                  <Icon className="size-5" aria-hidden />
                </span>
                <h3 className="text-base font-semibold">{title}</h3>
                <p className="text-sm text-pretty text-muted-foreground">{text}</p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <div className="border-y bg-card">
        <Section id="control-heading" title="You stay in control">
          <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {PROMISES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="icon-chip flex size-10 shrink-0 items-center justify-center rounded-lg">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div>
                  <h3 className="text-base font-semibold">{title}</h3>
                  <p className="mt-1 text-sm text-pretty text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <div className="border-y bg-card">
        <Section id="questions-heading" title="Common questions">
          <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
            {QUESTIONS.map(({ question, answer }) => (
              <div key={question}>
                <dt className="font-heading text-base font-semibold">{question}</dt>
                <dd className="mt-1 text-sm text-pretty text-muted-foreground">{answer}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-8 text-sm text-muted-foreground">
            More in{' '}
            <Link to="/about" className="font-medium text-foreground underline">
              About
            </Link>
            , the{' '}
            <Link to="/privacy" className="font-medium text-foreground underline">
              Privacy Policy
            </Link>{' '}
            and the{' '}
            <Link to="/terms" className="font-medium text-foreground underline">
              Terms
            </Link>
            .
          </p>
        </Section>
      </div>

      <section aria-labelledby="start-heading" className="px-4 py-16 text-center sm:px-8 sm:py-20">
        <h2
          id="start-heading"
          className="text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl"
        >
          See what your Google Ads are really doing
        </h2>
        <p className="mx-auto mt-2 max-w-md text-pretty text-muted-foreground">
          Create an account, connect Google Ads and your store, and get your first check-up.
        </p>
        <Button asChild size="lg" className="mt-6">
          <Link to="/signup">Get started</Link>
        </Button>
      </section>
    </>
  );
}
