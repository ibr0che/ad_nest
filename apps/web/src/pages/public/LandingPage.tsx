import type { ReactNode } from 'react';
import {
  CircleCheckIcon,
  MessageSquareTextIcon,
  PlugIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { GrowBar } from '@/components/glass/GrowBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { usePageTitle } from '@/hooks/usePageTitle';
import { SITE_NAME } from '@/lib/site';

const STEPS = [
  {
    icon: PlugIcon,
    title: 'Connect',
    text: 'Link your Google Ads account and your Shopify store. Your campaigns, spend and products appear in one place.',
  },
  {
    icon: MessageSquareTextIcon,
    title: 'Ask',
    text: 'Ask the assistant a question in plain words, or have it review every campaign. It explains what it sees and suggests changes.',
  },
  {
    icon: CircleCheckIcon,
    title: 'Approve',
    text: 'Each suggestion waits for your decision with the figures behind it. Nothing changes in Google Ads until you approve.',
  },
];

const PROMISES = [
  {
    icon: ShieldCheckIcon,
    title: 'The AI proposes. You decide.',
    text: 'The assistant has no access to your accounts. It can only suggest a short list of changes to budgets, campaigns and keywords, and an owner approves every one.',
  },
  {
    icon: SparklesIcon,
    title: 'Limits it cannot talk its way past',
    text: `${SITE_NAME}’s own code checks every suggestion before you see it. A budget change larger than 20% is refused, however the request is worded.`,
  },
  {
    icon: ScrollTextIcon,
    title: 'A record of every change',
    text: 'Who proposed what, who approved it and when, kept in an activity log that cannot be edited.',
  },
];

const QUESTIONS = [
  {
    question: `Can ${SITE_NAME} spend my money without asking?`,
    answer:
      'No. It never changes a budget or a campaign by itself. Every change is one an owner of your business approved.',
  },
  {
    question: 'What can the assistant change?',
    answer:
      'It can suggest a new daily budget or keyword bid (up to 20% either way), pausing or resuming a campaign or a keyword, adding a keyword, and adding a negative keyword. It cannot create campaigns or ads, and it never changes anything in your Shopify store.',
  },
  {
    question: 'What does it see?',
    answer:
      'Your campaigns’ names, budgets, spend, clicks and conversions, your keywords and the searches that triggered your ads, and your products’ titles, prices and stock. It never sees passwords or access tokens.',
  },
  {
    question: 'Can I disconnect?',
    answer: `Yes, at any time, on the Connections page. Disconnecting deletes the stored access and ${SITE_NAME}’s copy of your campaigns or products. For Google Ads the access is also withdrawn at Google. For Shopify, uninstall the app in your Shopify admin to remove it from the store.`,
  },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-8">
      <h2 id={id} className="mb-6 text-2xl font-semibold tracking-tight text-balance">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** What a suggestion looks like, drawn with made-up figures and labelled as an example. */
function ExampleSuggestion() {
  return (
    <Card className="gap-3 p-5" aria-label="Example of a suggestion">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">Example</Badge>
        <Badge variant="secondary">AI suggestion</Badge>
      </div>
      <p className="font-medium">Change daily budget from $50.00 to $55.00</p>
      <p className="text-sm text-muted-foreground">
        Brand search has the lowest cost per conversion in the account and is spending its whole
        daily budget, so a small increase is likely to bring more of the same.
      </p>
      <dl className="flex flex-wrap gap-2 text-sm">
        {[
          ['Spend this month', '$612.40'],
          ['Conversions', '96'],
          ['Cost per conversion', '$6.38'],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-1.5 rounded-md bg-muted px-2 py-1">
            <dt className="text-muted-foreground">{label}:</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Daily budget used</p>
        <GrowBar percent={96} />
      </div>
      <div className="flex gap-2" aria-hidden>
        <span className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
          Approve
        </span>
        <span className="rounded-lg border px-3 py-1.5 text-sm font-medium">Reject</span>
      </div>
    </Card>
  );
}

/** The first page a visitor sees. Someone already signed in never reaches it. */
export function LandingPage() {
  usePageTitle('AI-assisted Google Ads for small businesses');

  return (
    <>
      <section className="mx-auto grid w-full max-w-5xl items-center gap-10 px-4 py-14 sm:px-8 sm:py-20 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Run your Google Ads with an assistant that asks before it acts
          </h1>
          <p className="mt-5 max-w-xl text-lg text-pretty text-muted-foreground">
            {SITE_NAME} shows you your campaigns, answers your questions about them, and suggests
            changes when you ask. You approve each one, and only then does it reach Google Ads.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/signup">Get started</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/login">Sign in</Link>
            </Button>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            For owners of small online shops. Works with Google Ads and Shopify.
          </p>
        </div>
        <ExampleSuggestion />
      </section>

      <div className="border-y bg-card">
        <Section id="how-heading" title="How it works">
          <ol className="grid gap-6 sm:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, text }, index) => (
              <li key={title}>
                <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Icon className="size-5" aria-hidden />
                </span>
                <h3 className="font-medium">
                  {index + 1}. {title}
                </h3>
                <p className="mt-1 text-sm text-pretty text-muted-foreground">{text}</p>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      <Section id="control-heading" title="You stay in control">
        <ul className="grid gap-4 md:grid-cols-3">
          {PROMISES.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Card className="h-full gap-2 p-5">
                <Icon className="size-5 text-primary" aria-hidden />
                <h3 className="font-medium">{title}</h3>
                <p className="text-sm text-pretty text-muted-foreground">{text}</p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="questions-heading" title="Common questions">
        <dl className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          {QUESTIONS.map(({ question, answer }) => (
            <div key={question}>
              <dt className="font-medium">{question}</dt>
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

      <section
        aria-labelledby="start-heading"
        className="border-t bg-card px-4 py-14 text-center sm:px-8"
      >
        <h2 id="start-heading" className="text-2xl font-semibold tracking-tight text-balance">
          See what your campaigns are doing
        </h2>
        <p className="mx-auto mt-2 max-w-md text-pretty text-muted-foreground">
          Create an account, connect Google Ads, and ask your first question.
        </p>
        <Button asChild size="lg" className="mt-6">
          <Link to="/signup">Get started</Link>
        </Button>
      </section>
    </>
  );
}
