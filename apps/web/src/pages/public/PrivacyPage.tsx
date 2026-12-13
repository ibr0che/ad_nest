import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { PRIVACY_UPDATED, SITE_NAME } from '@/lib/site';
import { SupportContact } from './ContactPage';

const SECTIONS: ContentSection[] = [
  {
    heading: 'What we collect',
    body: (
      <ul>
        <li>
          <strong>Your account:</strong> your email address, your name and profile picture if you
          give them, your organization’s name, and your role in it. Your password is handled by our
          sign-in provider and we never see it.
        </li>
        <li>
          <strong>What you tell us about your business,</strong> if you fill it in under Settings:
          what you sell, who your customers are, where you sell, your website, your monthly ad
          budget, and figures such as order value and margin.
        </li>
        <li>
          <strong>Google Ads data,</strong> once you connect an account: your campaigns, ad groups,
          keywords and negative keywords; the search terms that triggered your ads; the web
          addresses your ads lead to; daily spend, impressions, clicks and conversions; each
          campaign’s type, bidding and status; your conversion actions; Google’s recommendations for
          the account; and the account’s status and account budget.
        </li>
        <li>
          <strong>Shopify data,</strong> once you connect a store: your products and their variants
          (titles, descriptions, web addresses, SKUs, prices, status, stock, and the cost per item
          you entered in Shopify), and your orders from the last 60 days: what was sold, when, for
          how much, and what was refunded. We do not collect your customers’ names, email addresses,
          postal addresses or phone numbers.
        </li>
        <li>
          <strong>TikTok,</strong> if you connect your TikTok ad accounts: the access token TikTok
          issues, the ids of the ad accounts you allowed, the permissions you approved, who in your
          organization connected them and when, and any error TikTok returns. {SITE_NAME} does not
          read your TikTok ads or their figures today. If we start to, we will update this policy
          first and say what is read.
        </li>
        <li>
          <strong>Meta (Facebook and Instagram) ads,</strong> if an owner connects them: the access
          token Meta issues and when it expires, the permissions you granted or declined, the number
          Meta uses for your Facebook sign-in within {SITE_NAME} (an id that only works for our app,
          kept so that a deletion request from Facebook can find your connections), the ad accounts
          your Meta sign-in can reach (their ids and names) and the one you chose, who in your
          organization connected them and when, when your campaigns were last read, and any error
          Meta returns. Your campaigns (names, status, objective, budgets and dates) and their
          figures (spend, impressions, clicks, click-through rate, cost per click and actions such
          as purchases or leads) are read from Meta each time you look at them and are not stored.
          We do not read your Facebook profile, your pages, your posts or your friends.
        </li>
        <li>
          <strong>Stripe data,</strong> if an owner connects your Stripe account: from your
          payments, refunds, disputes, fees, invoices and subscriptions we read and store the
          amounts, fees, currency and dates, the status and start date of each current subscription,
          and Stripe’s own ids for your account and for the transactions, subscriptions and
          customers. Stripe’s answers can contain more about a payment or an invoice, such as a
          customer’s name or email address; we do not store or log any names, email addresses,
          postal addresses or card details.
        </li>
        <li>
          <strong>Events from Zapier,</strong> if an owner connects it: the business events your
          Zaps send us, such as a sale, a lead or a booking, with their amount, product and where
          the visitor came from. A customer reference sent with an event is stored only in a
          scrambled form that cannot be read back.
        </li>
        <li>
          <strong>Access tokens</strong> that Google, Shopify, TikTok, Meta and Stripe issue when
          you connect. They are encrypted before they are stored and are never shown to anyone,
          including you.
        </li>
        <li>
          <strong>What you do in {SITE_NAME}:</strong> the changes you propose, approve or reject;
          your Autopilot and email settings; the questions you type to the AI assistant and its
          answers; the ad ideas, landing page drafts and campaign plans written for you and your
          edits to them; and a log of who changed what and when.
        </li>
        <li>
          <strong>Your organization’s access:</strong> which features your organization can use,
          since when, and how much of them has been used.
        </li>
      </ul>
    ),
  },
  {
    heading: 'How we use it',
    body: (
      <>
        <p>
          Only to provide the service: to show you your campaigns and how they are doing, to check
          your account for problems, to produce the assistant’s answers, suggestions and drafts, to
          apply the changes you approve or that you allowed Autopilot to make, to bill you for your
          plan, and to keep the service secure. We do not sell your data, and we do not use it for
          advertising of our own.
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
        <p>
          What we receive from TikTok is used only to keep your connection working and, once it is
          built, to show you your TikTok ads and suggest changes to them. It is not sold, not shared
          with other advertisers, not combined with other organizations’ data, and not used to train
          AI models.
        </p>
        <p>
          What we receive from Meta is used only to show your organization its own Meta campaigns
          and their results, and to keep the connection working. It is not sold, not shared with
          other advertisers or data brokers, not combined with other organizations’ data, not used
          for advertising of our own, and not used to train AI models. {SITE_NAME} does not change
          anything in your Meta ad accounts today; if that changes, we will update this policy
          first.
        </p>
        <p>
          What we receive from Stripe is used only to show your organization its own revenue next to
          its ad spend. It is not sold, not shared with other advertisers, not combined with other
          organizations’ data, and not sent to AI models. {SITE_NAME} cannot take payments, make
          refunds or change anything in your Stripe account.
        </p>
      </>
    ),
  },
  {
    heading: 'The AI assistant',
    body: (
      <>
        <p>
          When you ask the assistant something, ask it to review your campaigns, or ask it to write
          ad ideas, a landing page draft or a campaign plan, the information it needs is sent to an
          AI model: your campaign figures and statuses, your keywords and search terms, the changes
          waiting for your decision, what you told us about your business, your products’ titles,
          descriptions, prices and stock, and the words you typed. For a change that carries more
          risk, a second AI model is asked to check the suggestion and sees that suggestion and the
          figures behind it.
        </p>
        <p>
          The models receive no passwords, no access tokens and no organization identifiers. They
          are run by other companies, and we require that your data only be processed by providers
          that do not store it or train on it. We keep your question, the assistant’s answer, and a
          record that each call happened (which model, how long it took, how much it used); we do
          not keep the full text that was sent to the model.
        </p>
        <p>
          The assistant cannot change anything itself. Its suggestions are checked by our own code
          and wait for an owner’s approval. If an owner switches Autopilot on, {SITE_NAME} applies
          certain changes without asking, within the limits that owner set; that decision is made by
          fixed rules in our code, not by an AI model.
        </p>
      </>
    ),
  },
  {
    heading: 'Who else handles your data',
    body: (
      <>
        <p>We share data only with the companies needed to run the service:</p>
        <ul>
          <li>our database and sign-in provider, which stores your account and your data;</li>
          <li>
            Google and Shopify, to read your accounts and to make the changes you approved or
            allowed; TikTok, to set up and end a connection; and Meta, to read your ad accounts,
            campaigns and figures (Meta also tells us when you ask Facebook to delete your data);
            Stripe, to read your account (Stripe also tells us when something in it changes);
          </li>
          <li>the AI model providers described above;</li>
          <li>
            a provider of temporary preview servers, when you ask to preview a landing page draft:
            the draft pages, which contain your product’s details, are placed on a private server
            that is deleted within minutes;
          </li>
          <li>
            Zapier, if an owner connects it: your Zaps can read a list of recent events in your
            account (a campaign created, a status or budget changed, an alert, a new suggestion),
            with the campaign’s name and budget. Zapier cannot change anything in {SITE_NAME} or in
            your ad account;
          </li>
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
        {SITE_NAME} stores three things in your browser: the session that keeps you signed in, your
        choice of light or dark theme, and which “What’s new” notes you have already seen. We use no
        advertising or tracking cookies. If you open a landing page preview, the preview server sets
        one cookie of its own once you accept its notice.
      </p>
    ),
  },
  {
    heading: 'How long we keep it',
    body: (
      <>
        <p>For as long as your account is open, with these exceptions:</p>
        <ul>
          <li>
            Search-term figures older than 90 days and the history of syncs older than 90 days are
            removed.
          </li>
          <li>
            Disconnecting Google Ads deletes the stored access token and our copy of your campaigns,
            with their keywords, search terms, figures and ad drafts, straight away, and withdraws
            our access at Google.
          </li>
          <li>
            Disconnecting Shopify deletes the stored access token and our copy of your products and
            orders straight away. To remove the app from the store, uninstall it in your Shopify
            admin. We keep a record of the Shopify store addresses you connected, and when, after
            you disconnect them, until you close your account or Shopify asks us to delete the
            store’s data.
          </li>
          <li>
            Disconnecting TikTok asks TikTok to cancel the access token and deletes our copy of it,
            with the list of ad accounts and permissions, straight away.
          </li>
          <li>
            Disconnecting Meta asks Meta to withdraw {SITE_NAME}’s access and deletes our copy of
            the access token, the list of ad accounts and the permissions straight away. A Meta
            sign-in ends by itself after about 60 days unless an owner connects again.
          </li>
          <li>
            Disconnecting Stripe deletes the stored access token and our copy of your payments and
            subscriptions straight away; connecting again replaces that copy. If you only uninstall{' '}
            {SITE_NAME} in Stripe, we stop reading your account, but the copy stays until an owner
            disconnects Stripe here.
          </li>
          <li>
            When Facebook sends us a deletion request, we delete the Meta connections made with that
            Facebook sign-in straight away. We keep only a record that a request was handled: its
            confirmation code, when it arrived and was completed, and how many connections were
            deleted. That record contains nothing that identifies you, and is kept so the status
            page can answer for the code Facebook gave you.
          </li>
          <li>
            Ending a Zapier connection cancels its access at once. Events Zapier already sent us are
            kept until you close your account or ask us to delete them.
          </li>
          <li>
            A campaign you delete through {SITE_NAME} is removed in Google Ads for good, and from
            our copy at the next sync. The request and its decision stay in your history.
          </li>
        </ul>
        <p>
          When you close your account we delete your data, except the records we are required to
          keep by law.
        </p>
      </>
    ),
  },
  {
    heading: 'Your choices',
    body: (
      <p>
        You can disconnect Google Ads, Shopify, TikTok, Meta, Stripe or Zapier at any time under
        Settings, Connections, and you can also withdraw {SITE_NAME}’s access from your Google,
        Shopify, Facebook or Stripe account settings. Autopilot is off until an owner switches it
        on, and can be switched off at any time. You can ask us for a copy of your data, to correct
        it, or to delete it, by writing to <SupportContact />. Depending on where you live, you may
        have further rights under your local data-protection law, including the right to complain to
        your regulator.
      </p>
    ),
  },
  {
    id: 'delete-your-data',
    heading: 'Deleting your data',
    body: (
      <>
        <p>You can have your data deleted in any of these ways:</p>
        <ul>
          <li>
            <strong>Disconnect a service</strong> under Settings, Connections. What we hold from
            that service is deleted at once, as described above.
          </li>
          <li>
            <strong>Remove {SITE_NAME} from Facebook:</strong> in Facebook, open Settings and
            privacy, Settings, then Business integrations (or Apps and websites), remove {SITE_NAME}{' '}
            and send the request to delete your data. Facebook tells us, and we delete every Meta
            connection you made, with its access token, ad account list and permissions, straight
            away. Facebook gives you a confirmation code and a link to our{' '}
            <Link to="/data-deletion">data deletion page</Link>, which shows the request’s status
            for that code. The page also explains every way to have your data deleted.
          </li>
          <li>
            <strong>Ask us</strong> by writing to <SupportContact /> from the email address you sign
            in with, saying what you want deleted: a connection’s data (for example everything from
            Meta), or your whole account. We confirm by email and complete the deletion within 30
            days, keeping only the records the law requires us to keep.
          </li>
        </ul>
      </>
    ),
  },
  {
    heading: 'Security',
    body: (
      <p>
        Each organization’s data is separated from every other’s in the database itself, not only in
        the application. Access tokens are encrypted, connections use HTTPS, and every change a
        person makes is recorded in a log that cannot be edited.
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
      updated={PRIVACY_UPDATED}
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
