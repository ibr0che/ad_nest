import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { LEGAL_UPDATED, SITE_NAME } from '@/lib/site';
import { SupportContact } from './ContactPage';

const SECTIONS: ContentSection[] = [
  {
    heading: 'The service',
    body: (
      <p>
        {SITE_NAME} connects to your Google Ads account and your Shopify store, shows you your
        campaigns and products, and offers an AI assistant that suggests changes to your campaigns.
        A suggested or proposed change is applied to Google Ads only after an owner of your
        organization approves it.
      </p>
    ),
  },
  {
    heading: 'Your account',
    body: (
      <ul>
        <li>Give accurate information and keep your sign-in details to yourself.</li>
        <li>You are responsible for what is done through your account and by people you invite.</li>
        <li>
          Only connect Google Ads accounts and Shopify stores that you own or are authorized to
          manage.
        </li>
      </ul>
    ),
  },
  {
    heading: 'Your advertising and your money',
    body: (
      <>
        <p>
          You stay in control of your advertising. {SITE_NAME} never spends money on your behalf by
          itself: what you pay for advertising is between you and Google, and every change to a
          budget or a campaign’s status is one that an owner of your organization approved.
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
    heading: 'Acceptable use',
    body: (
      <ul>
        <li>Do not use {SITE_NAME} to break the law or Google’s or Shopify’s own terms.</li>
        <li>
          Do not try to reach another organization’s data or to get around the service’s limits.
        </li>
        <li>
          Do not disrupt the service, probe it for weaknesses without our consent, or resell it.
        </li>
      </ul>
    ),
  },
  {
    heading: 'Other companies’ services',
    body: (
      <p>
        {SITE_NAME} depends on Google Ads, Shopify and an AI model provider, each run by another
        company under its own terms. We are not responsible for their outages or their decisions,
        such as a change they refuse or an account they restrict.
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
        advertising spend, or indirect or consequential losses arising from your use of the service.
        Nothing in these terms limits liability that cannot be limited by law.
      </p>
    ),
  },
  {
    heading: 'Ending your use',
    body: (
      <p>
        You can stop using {SITE_NAME} at any time, disconnect your accounts on the Connections
        page, and ask us to close your account by writing to <SupportContact />. We may suspend or
        close an account that breaks these terms or puts the service or other customers at risk.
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
