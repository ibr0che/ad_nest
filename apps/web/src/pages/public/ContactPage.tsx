import { Link } from 'react-router';
import { ContentPage, type ContentSection } from '@/components/ContentPage';
import { SITE_NAME, SUPPORT_EMAIL } from '@/lib/site';

/** The address as a link, or a plain statement while none has been published. */
export function SupportContact() {
  return SUPPORT_EMAIL ? (
    <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
  ) : (
    <span>the contact address published on this page (not yet available)</span>
  );
}

const SECTIONS: ContentSection[] = [
  {
    heading: 'Support',
    body: (
      <p>
        For help with your account, a connection that will not link, or a change that did not apply,
        write to <SupportContact />. Tell us the email address you sign in with and what you were
        doing; never send a password.
      </p>
    ),
  },
  {
    heading: 'Privacy and your data',
    body: (
      <p>
        To ask what we hold about you, to have it corrected or deleted, or to close your account,
        write to the same address. The <Link to="/privacy">Privacy Policy</Link> explains what we
        collect and why.
      </p>
    ),
  },
  {
    heading: 'Security',
    body: (
      <p>
        If you believe you have found a security problem in {SITE_NAME}, please tell us privately at
        the same address before sharing it publicly, so we can fix it first.
      </p>
    ),
  },
];

export function ContactPage() {
  return (
    <ContentPage
      title="Contact"
      intro={<p>We read every message and aim to answer within two working days.</p>}
      sections={SECTIONS}
    />
  );
}
