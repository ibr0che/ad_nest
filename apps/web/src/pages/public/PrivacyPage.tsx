import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { LEGAL_UPDATED, SITE_NAME } from '@/lib/site';
import { SupportContact } from './ContactPage';

const SECTIONS: ContentSection[] = [
  {
    heading: 'What we collect',
    body: (
      <ul>
        <li>
          <strong>Your account:</strong> your email address, your name if you give it, your
          organization’s name, and your role in it. Your password is handled by our sign-in provider
          and we never see it.
        </li>
        <li>
          <strong>Google Ads data,</strong> once you connect an account: your campaigns’ names,
          status, budgets, and their spend, impressions, clicks and conversions, and the names of
          their ad groups. Your keywords and the search terms that triggered your ads are read from
          Google when you use the AI assistant. We do not keep a copy of them, except the ones named
          in a change you are asked to approve or in one of the assistant’s answers.
        </li>
        <li>
          <strong>Shopify data,</strong> once you connect a store: your products and their variants
          (titles, SKUs, prices, status, stock, and the cost per item you entered in Shopify), and
          your orders from the last 60 days: what was sold, when, for how much, and what was
          refunded. We do not collect your customers’ names, email addresses, postal addresses or
          phone numbers.
        </li>
        <li>
          <strong>Access tokens</strong> that Google and Shopify issue when you connect. They are
          encrypted before they are stored and are never shown to anyone, including you.
        </li>
        <li>
          <strong>What you do in {SITE_NAME}:</strong> the changes you propose, approve or reject,
          the questions you type to the AI assistant and its answers, and a log of who changed what
          and when.
        </li>
      </ul>
    ),
  },
  {
    heading: 'How we use it',
    body: (
      <>
        <p>
          Only to provide the service: to show you your campaigns and products, to produce the
          assistant’s answers and suggestions, to apply the changes you approve, and to keep the
          service secure. We do not sell your data, and we do not use it for advertising of our own.
        </p>
        <p>
          {SITE_NAME}’s use of information received from Google APIs adheres to the{' '}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. Google Ads data is not used to train
          general-purpose AI models.
        </p>
      </>
    ),
  },
  {
    heading: 'The AI assistant',
    body: (
      <p>
        When you ask the assistant something, or ask it to review your campaigns, your campaign
        figures, your keywords and search terms, the changes waiting for your decision, and your
        products’ titles, prices and stock are sent to an AI model so it can answer. The model
        receives no passwords, no access tokens and no organization identifiers. Where the model is
        run by another company, we ask that it only be processed by providers that do not store it
        or train on it. The assistant cannot change anything: its suggestions are checked by our own
        code and wait for your approval.
      </p>
    ),
  },
  {
    heading: 'Who else handles your data',
    body: (
      <>
        <p>We share data only with the companies needed to run the service:</p>
        <ul>
          <li>our database and sign-in provider, which stores your account and your data;</li>
          <li>Google and Shopify, to read your accounts and apply the changes you approve;</li>
          <li>the AI model provider described above;</li>
          <li>
            our hosting and email providers, to run the site and send sign-in emails and, to an
            organization’s owners, an email when changes are waiting for their approval (owners can
            switch that one off in Settings).
          </li>
        </ul>
        <p>We may also disclose data when the law requires it.</p>
      </>
    ),
  },
  {
    heading: 'Cookies and storage in your browser',
    body: (
      <p>
        {SITE_NAME} stores two things in your browser: the session that keeps you signed in, and
        your choice of light or dark theme. Both are necessary for the site to work. We use no
        advertising or tracking cookies.
      </p>
    ),
  },
  {
    heading: 'How long we keep it',
    body: (
      <p>
        For as long as your account is open. Disconnecting Google Ads or Shopify deletes the stored
        access tokens and our copy of your campaigns or products straight away. Disconnecting Google
        Ads also withdraws our access at Google; to remove the app from a Shopify store, uninstall
        it in your Shopify admin. We keep a record of the Shopify store addresses you connected, and
        when, after you disconnect them, until you close your account or Shopify asks us to delete
        the store’s data. When you close your account we delete your data, except the records we are
        required to keep by law.
      </p>
    ),
  },
  {
    heading: 'Your choices',
    body: (
      <p>
        You can disconnect Google Ads or Shopify at any time on the Connections page, and you can
        also withdraw {SITE_NAME}’s access from your Google or Shopify account settings. You can ask
        us for a copy of your data, to correct it, or to delete it, by writing to <SupportContact />
        . Depending on where you live, you may have further rights under your local data-protection
        law, including the right to complain to your regulator.
      </p>
    ),
  },
  {
    heading: 'Security',
    body: (
      <p>
        Each organization’s data is separated from every other’s in the database itself, not only in
        the application. Access tokens are encrypted, connections use HTTPS, and every change is
        recorded in a log that cannot be edited.
      </p>
    ),
  },
  {
    heading: 'Changes to this policy',
    body: (
      <p>
        If we change this policy we will update the date above, and for a significant change we will
        tell you by email or in the app before it takes effect. See also our{' '}
        <Link to="/terms">Terms of Service</Link>.
      </p>
    ),
  },
];

export function PrivacyPage() {
  return (
    <ContentPage
      title="Privacy Policy"
      updated={LEGAL_UPDATED}
      intro={
        <p>
          This policy explains what {SITE_NAME} collects when you use it, what we do with it, and
          the choices you have.
        </p>
      }
      sections={SECTIONS}
    />
  );
}
