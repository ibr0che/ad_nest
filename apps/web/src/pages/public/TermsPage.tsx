import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { LEGAL_UPDATED, SITE_NAME } from '@/lib/site';
import { SupportContact } from './ContactPage';

const SECTIONS: ContentSection[] = [
  {
    heading: 'The service',
    body: (
      <>
        <p>
          {SITE_NAME} connects to your Google Ads account and your Shopify store, shows you your
          campaigns and how they are doing, checks the account for problems, and offers an AI
          assistant that answers questions, suggests changes to your campaigns, and writes ad ideas,
          landing page drafts and plans for new campaigns. You can also connect your TikTok ad
          accounts; {SITE_NAME} keeps that connection but does not yet read or change anything in
          TikTok.
        </p>
        <p>
          A change is made in Google Ads only after an owner of your organization approves it, or,
          if an owner has switched Autopilot on, when it falls within the limits that owner set.
          Anything {SITE_NAME} creates in Google Ads is created paused; switching it on is a
          separate decision. Landing page drafts are never published to your store.
        </p>
      </>
    ),
  },
  {
    heading: 'Your account',
    body: (
      <ul>
        <li>Give accurate information and keep your sign-in details to yourself.</li>
        <li>You are responsible for what is done through your account and by people you invite.</li>
        <li>
          Only connect ad accounts, stores and other tools that you own or are authorized to manage.
        </li>
      </ul>
    ),
  },
  {
    heading: 'Plans and payment',
    body: (
      <>
        <p>
          What {SITE_NAME} does for you, and how much, depends on your plan. Your plan and its price
          are agreed with us before your organization starts using it, and {SITE_NAME} does not take
          payment inside the app. To change or end your plan, write to <SupportContact />; an ended
          plan runs until the end of the period already paid for.
        </p>
        <p>
          When a plan ends, a payment fails or a limit is reached, the features that depend on it
          stop working. {SITE_NAME} does not pause your ads, change your campaigns or delete your
          data because of your plan. For a question about a charge, write to <SupportContact />.
        </p>
      </>
    ),
  },
  {
    heading: 'Your advertising and your money',
    body: (
      <>
        <p>
          You stay in control of your advertising. What you pay for advertising is between you and
          Google. {SITE_NAME} changes a budget, a campaign or an ad only when an owner of your
          organization approved that change, or when Autopilot made it under settings an owner
          chose.
        </p>
        <p>
          Autopilot is off until an owner switches it on. It can then change budgets without asking,
          within the limits that owner set. Only if the owner also switches on deleting campaigns,
          it can delete a campaign that meets the rule shown in Settings for a campaign that wastes
          money. You are responsible for the changes you approve and for what Autopilot does under
          your settings.
        </p>
        <p>
          <strong>Deleting a campaign is permanent.</strong> Whether you delete it yourself, approve
          a suggestion to delete it, or let Autopilot delete it, Google Ads does not switch a
          removed campaign back on, and {SITE_NAME} cannot restore it.
        </p>
        <p>
          The assistant’s answers and suggestions are information, not professional, financial or
          legal advice. An AI can be wrong. Review each suggestion before approving it. We do not
          promise that any change will increase your sales or lower your costs.
        </p>
      </>
    ),
  },
  {
    heading: 'What the AI writes for you',
    body: (
      <p>
        Ad text, landing page drafts and campaign plans are written by an AI model from your
        products and what you told us about your business. Our code checks them against Google’s
        limits and our own rules, but it cannot know whether every statement about your products is
        true. Read them before you approve them. You are responsible for the ads that run in your
        account, including that they are accurate and follow Google’s advertising policies. What is
        written for you is yours to use.
      </p>
    ),
  },
  {
    heading: 'Acceptable use',
    body: (
      <ul>
        <li>
          Do not use {SITE_NAME} to break the law or Google’s, Shopify’s or TikTok’s own terms.
        </li>
        <li>
          Do not try to reach another organization’s data or to get around the service’s limits.
        </li>
        <li>
          Do not disrupt the service, probe it for weaknesses without our consent, or resell it.
        </li>
        <li>
          Do not send {SITE_NAME} your customers’ personal details, for example through Zapier.
        </li>
      </ul>
    ),
  },
  {
    heading: 'Other companies’ services',
    body: (
      <p>
        {SITE_NAME} depends on Google Ads, Shopify, TikTok and AI model providers, and can be
        connected to tools such as Zapier, each run by another company under its own terms. We are
        not responsible for their outages or their decisions, such as a change they refuse, an ad
        they disapprove or an account they restrict, or for what a tool you connected does with the
        information it reads.
      </p>
    ),
  },
  {
    heading: 'Availability and changes',
    body: (
      <p>
        We work to keep the service running and correct, but we provide it “as is”, without a
        guarantee that it will be uninterrupted or free of errors. We may add, change or remove
        features, and will tell you in advance of a change that takes something important away.
      </p>
    ),
  },
  {
    heading: 'Limits on our liability',
    body: (
      <p>
        To the extent the law allows, {SITE_NAME} is not liable for lost profits, lost revenue,
        advertising spend, a campaign deleted with your approval or under your Autopilot settings,
        or indirect or consequential losses arising from your use of the service. Nothing in these
        terms limits liability that cannot be limited by law.
      </p>
    ),
  },
  {
    heading: 'Ending your use',
    body: (
      <p>
        You can stop using {SITE_NAME} at any time, disconnect your accounts under Settings,
        Connections, and ask us to close your account by writing to <SupportContact />. We may
        suspend or close an account that breaks these terms or puts the service or other customers
        at risk.
      </p>
    ),
  },
  {
    heading: 'Changes to these terms',
    body: (
      <p>
        If we change these terms we will update the date above and, for a significant change, tell
        you by email or in the app before it takes effect. Continuing to use the service after that
        means you accept the new terms. Our <Link to="/privacy">Privacy Policy</Link> explains how
        we handle your data.
      </p>
    ),
  },
];

export function TermsPage() {
  return (
    <ContentPage
      title="Terms of Service"
      updated={LEGAL_UPDATED}
      intro={
        <p>
          These terms are the agreement between you and {SITE_NAME} for using the service. By
          creating an account you accept them.
        </p>
      }
      sections={SECTIONS}
    />
  );
}
