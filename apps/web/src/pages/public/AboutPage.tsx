import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { Button } from '@/components/ui/button';
import { SITE_NAME } from '@/lib/site';

const SECTIONS: ContentSection[] = [
  {
    heading: 'What it does',
    body: (
      <ul>
        <li>
          Connects to your Google Ads account and your Shopify store, and shows your campaigns,
          spend, clicks, conversions and products in one place.
        </li>
        <li>
          Lets you ask an AI assistant questions about your campaigns in plain words, or ask it to
          review all of them.
        </li>
        <li>
          Turns the assistant’s suggestions into proposed changes: a new daily budget or keyword
          bid, pausing or resuming a campaign or a keyword, and new or negative keywords.
        </li>
        <li>Applies a change to Google Ads only after an owner of your business approves it.</li>
      </ul>
    ),
  },
  {
    heading: 'How the AI is kept in check',
    body: (
      <>
        <p>
          The assistant proposes; it never applies a change. It has no access to your accounts. It
          is shown your campaign figures, keywords and products, and answers with suggestions, and{' '}
          {SITE_NAME}’s own code checks every suggestion against fixed limits before you ever see
          it. A budget change larger than 20% is refused, for example, however the request is
          worded.
        </p>
        <p>
          The figures shown beside each suggestion are calculated by {SITE_NAME} from your account
          data, not written by the AI. Every decision is recorded in an activity log that cannot be
          edited.
        </p>
      </>
    ),
  },
  {
    heading: 'Who it is for',
    body: (
      <p>
        Owners of small online shops who run their own Google Ads and want a second pair of eyes on
        their spending, without handing the keys to an agency or to software that acts on its own.
      </p>
    ),
  },
];

export function AboutPage() {
  return (
    <ContentPage
      title={`About ${SITE_NAME}`}
      intro={
        <p>
          {SITE_NAME} helps small businesses run their Google Ads with an AI assistant that explains
          what it sees and suggests changes, while every change stays your decision.
        </p>
      }
      sections={SECTIONS}
    >
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/signup">Get started</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/contact">Contact us</Link>
        </Button>
      </div>
    </ContentPage>
  );
}
