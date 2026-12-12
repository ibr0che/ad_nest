import type { ReactNode } from 'react';
import {
  BotIcon,
  CameraIcon,
  CircleCheckIcon,
  ClipboardCheckIcon,
  LayoutTemplateIcon,
  LightbulbIcon,
  MessageSquareTextIcon,
  PauseCircleIcon,
  PlugIcon,
  ScrollTextIcon,
  SearchCheckIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  StoreIcon,
  TvIcon,
  WandSparklesIcon,
} from '@/components/icons';
import { Link } from 'react-router';
import { BrandTile, type Brand } from '@/components/BrandLogos';
import { GrowBar } from '@/components/GrowBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { usePageTitle } from '@/hooks/usePageTitle';
import { SITE_NAME } from '@/lib/site';

/*
 * Everything this page says must be true of what is built today (see CLAUDE.md, "Features").
 * The one exception is the "Coming later" section, which is labelled as plans, with no dates.
 */

const WORKS_WITH: { brand: Brand; name: string }[] = [
  { brand: 'google_ads', name: 'Google Ads' },
  { brand: 'shopify', name: 'Shopify' },
  { brand: 'meta_ads', name: 'Meta Ads' },
  { brand: 'zapier', name: 'Zapier' },
];

const STEPS = [
  {
    icon: PlugIcon,
    title: 'Connect',
    text: 'Link your Google Ads account and your Shopify store. Campaigns, spend, products, stock and orders come together in one place.',
  },
  {
    icon: SearchCheckIcon,
    title: 'See what matters',
    text: `${SITE_NAME} checks your account and lists what needs your attention first: tracking that is not working, spend with no results, products running out.`,
  },
  {
    icon: MessageSquareTextIcon,
    title: 'Get suggestions',
    text: 'Ask the assistant in plain words, or have it review every campaign. It explains what it sees and suggests specific changes.',
  },
  {
    icon: CircleCheckIcon,
    title: 'Approve',
    text: 'Each change waits for your decision with the figures behind it. Only then is it made in Google Ads, and checked afterwards.',
  },
];

const FEATURES = [
  {
    icon: ClipboardCheckIcon,
    title: 'Account check-up',
    text: 'Finds conversion tracking that never records, campaigns that are not running, searches that cost money and never lead to a sale, and budgets above what you planned to spend. Most important first.',
  },
  {
    icon: StoreIcon,
    title: 'Ads that know your store',
    text: 'Ad spend next to sales, cost of goods and stock. When a campaign is spending on products that are sold out or losing money, it suggests spending less there.',
  },
  {
    icon: BotIcon,
    title: 'An assistant you can ask',
    text: 'Questions about your account in plain words. It can suggest budget changes, pausing or resuming campaigns and keywords, new keywords, and searches to exclude.',
  },
  {
    icon: WandSparklesIcon,
    title: 'New campaign plans',
    text: 'Describe what you want to advertise and get a complete Search campaign built from your real products. Budget and bidding are set from your own figures, and you can edit everything.',
  },
  {
    icon: LightbulbIcon,
    title: 'Fresh ad ideas',
    text: 'New ads for a campaign, checked against Google’s rules and free of claims like “best” or “guaranteed” that your business has not stated.',
  },
  {
    icon: LayoutTemplateIcon,
    title: 'Landing page drafts',
    text: 'Two page designs for a product, written mostly from its own description, to preview and use as a starting point.',
  },
];

const PROMISES = [
  {
    icon: ShieldCheckIcon,
    title: 'The AI suggests. You decide.',
    text: 'The assistant cannot change anything itself. Every suggestion becomes a request that an owner of the business approves or rejects.',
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

/*
 * TikTok ad accounts can be connected today (Connections), but nothing is read from them yet:
 * say exactly that, so the site matches what the TikTok developer app is approved for.
 */
const COMING = [
  {
    icon: SmartphoneIcon,
    title: 'TikTok ads',
    badge: 'Connect now',
    text: 'Connect your TikTok ad accounts today. Next, AdNest will read how your TikTok ads are doing and suggest changes, which wait for your approval like any other.',
  },
  {
    icon: TvIcon,
    title: 'YouTube ads',
    badge: 'Planned',
    text: 'Video ads, alongside your Search campaigns.',
  },
  {
    icon: CameraIcon,
    title: 'Instagram ads',
    badge: 'Planned',
    text: 'Photo and story ads for your shop.',
  },
];

const QUESTIONS = [
  {
    question: `Can ${SITE_NAME} spend my money without asking?`,
    answer:
      'Not unless you choose to. Every change is one an owner approved, unless you switch on Autopilot (Pro plan). Autopilot only adjusts daily budgets, only within the percentage and daily spending ceiling you set, at most once a day per campaign. You can switch it off at any time.',
  },
  {
    question: 'What can the assistant change?',
    answer:
      'It can suggest a new daily budget or keyword bid (up to 20% either way), pausing or resuming a campaign or keyword, new keywords, and searches to exclude. New campaigns and ads are only created when an owner asks for them and approves, and they start paused.',
  },
  {
    question: 'Will it change my Shopify store?',
    answer: `No. ${SITE_NAME} only reads your products, stock and orders. It never reads your customers’ details, and landing pages stay as drafts in ${SITE_NAME}.`,
  },
  {
    question: 'What does it see?',
    answer:
      'Your campaigns, keywords, the searches that showed your ads, and their figures; your products’ titles, prices, costs and stock; and the answers you give about your business. If you connect them, also your Meta campaigns and their results, and the events Zapier sends. It never sees passwords or access tokens.',
  },
  {
    question: 'Does it work with YouTube, TikTok or Instagram ads?',
    answer: `${SITE_NAME} works with Google Search ads today. If you connect Meta Ads, it also reads your Facebook and Instagram campaigns and their results, but changes nothing there. You can already connect your TikTok ad accounts; reading their figures and suggesting changes there comes next. Managing YouTube and Instagram ads is planned after that.`,
  },
  {
    question: 'Can I disconnect?',
    answer: `Yes, at any time, on the Connections page. Disconnecting deletes the stored access and ${SITE_NAME}’s copy of your campaigns or products. For Google Ads the access is also withdrawn at Google. For Shopify, uninstall the app in your Shopify admin to remove it from the store.`,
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
    <section aria-labelledby={id} className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-8">
      <h2 id={id} className="text-3xl font-bold text-balance">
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
        <span className="rounded-lg border border-transparent bg-success-solid px-3 py-1.5 text-sm font-semibold text-on-solid">
          Approve
        </span>
        <span className="rounded-lg border border-destructive/50 px-3 py-1.5 text-sm font-semibold text-destructive">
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
          <h1 className="text-4xl leading-[1.08] font-bold text-balance sm:text-6xl">
            Google Ads for your shop, with an assistant that asks before it acts
          </h1>
          <p className="mt-5 max-w-xl text-lg text-pretty text-muted-foreground">
            {SITE_NAME} puts your ads and your store side by side, finds what is wasting money,
            plans new campaigns and writes fresh ads. Every change waits for your approval, and only
            then reaches Google Ads.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/signup">Get started</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
          <ul aria-label="Works with" className="mt-8 grid w-fit grid-cols-2 gap-x-6 gap-y-3">
            {WORKS_WITH.map(({ brand, name }) => (
              <li key={brand} className="flex items-center gap-2.5 font-semibold">
                <BrandTile brand={brand} className="size-10" />
                {name}
              </li>
            ))}
          </ul>
          <p className="mt-4 max-w-xl text-sm text-muted-foreground">
            For owners of small online shops. Works with Google Ads and Shopify. Connect Meta Ads
            and {SITE_NAME} reads your campaigns and results there, but changes nothing. Zapier, by
            invitation for now, sends in events such as leads and sales; it can never approve or
            change a campaign. TikTok ad accounts can be connected too, with more on the way.
          </p>
        </div>
        <ExampleSuggestion />
      </section>

      <div className="border-y bg-card">
        <Section id="how-heading" title="How it works">
          <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(({ icon: Icon, title, text }, index) => (
              <li key={title}>
                <span className="icon-chip mb-3 flex size-12 items-center justify-center rounded-lg">
                  <Icon className="size-7" aria-hidden />
                </span>
                <h3 className="text-lg font-semibold">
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
        title="What it does for you"
        intro="Help with the jobs that keep Google Ads working well, explained in plain words."
      >
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Card className="h-full gap-2 p-5">
                <span className="icon-chip mb-1 flex size-12 items-center justify-center rounded-lg">
                  <Icon className="size-7" aria-hidden />
                </span>
                <h3 className="text-lg font-semibold">{title}</h3>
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
                <span className="icon-chip flex size-12 shrink-0 items-center justify-center rounded-lg">
                  <Icon className="size-7" aria-hidden />
                </span>
                <div>
                  <h3 className="text-lg font-semibold">{title}</h3>
                  <p className="mt-1 text-sm text-pretty text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <Section
        id="coming-heading"
        title="More places to advertise"
        intro={`Your customers are not only on Google. We plan to bring the same approach (clear advice, your approval, a record of every change) to more of the places they spend time.`}
      >
        <ul className="grid gap-4 sm:grid-cols-3">
          {COMING.map(({ icon: Icon, title, badge, text }) => (
            <li key={title}>
              <Card className="h-full gap-2 p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="icon-chip flex size-12 items-center justify-center rounded-lg">
                    <Icon className="size-7" aria-hidden />
                  </span>
                  <Badge variant="outline">{badge}</Badge>
                </div>
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="text-sm text-pretty text-muted-foreground">{text}</p>
              </Card>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted-foreground">
          Reading TikTok figures and managing YouTube and Instagram ads are plans, not yet
          available, and we have not set dates for them.
        </p>
      </Section>

      <div className="border-y bg-card">
        <Section id="questions-heading" title="Common questions">
          <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
            {QUESTIONS.map(({ question, answer }) => (
              <div key={question}>
                <dt className="font-heading text-lg font-semibold">{question}</dt>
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

      <section aria-labelledby="start-heading" className="px-4 py-14 text-center sm:px-8">
        <h2 id="start-heading" className="text-3xl font-bold text-balance">
          See what your ads are really doing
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
