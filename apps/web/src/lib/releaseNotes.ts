import type { Role } from '@adnest/shared';

/**
 * What changed in AdNest, for the "What's new" pop-up (components/WhatsNew.tsx): each
 * signed-in person sees, once, every note added since the last one they closed.
 *
 * **To announce a change, add a note at the top of `RELEASE_NOTES`.** It is shown from the
 * deploy that contains it. Write for the people using the app: what they can now do, in
 * plain words, one to five short points. Fixes and internal work get no note, and a deploy
 * without a new note shows no pop-up.
 *
 * - `id` starts with the note's date and is never reused or changed once deployed: it is
 *   what a person's account remembers, and "newer" is worked out by comparing ids as text.
 *   Two notes on one day differ after the date ("2026-12-02-graphs", "2026-12-02-plans").
 * - `for` limits a note to customers or to admins; without it everyone signed in sees it.
 * - An old note can be deleted at any time; nobody is shown anything again because of it.
 */
export type ReleaseNote = {
  id: string;
  /** The day it shipped, yyyy-mm-dd. */
  date: string;
  title: string;
  points: string[];
  for?: 'customers' | 'admins';
};

/** Newest first. */
export const RELEASE_NOTES: ReleaseNote[] = [
  {
    id: '2026-12-17-organizations-and-people',
    date: '2026-12-17',
    title: 'Each organization has its own page',
    for: 'admins',
    points: [
      'Users is now part of Organizations: click an organization to see its people, owners first.',
      'A new organization is created together with its owner, who is invited by email.',
      'An organization without an owner says so, with a button to invite one.',
      'Audits is split into Customers (with their Shopify stores), Autopilot & AI, and Admins.',
    ],
  },
  {
    // After "2026-12-16-zzz-overview-and-settings" when ids are compared as text.
    id: '2026-12-16-zzzz-overview-at-a-glance',
    date: '2026-12-16',
    title: 'Your Overview at a glance',
    for: 'customers',
    points: [
      'The Summary starts with how your ads are doing and the one thing that most needs you.',
      'Each figure on the Summary opens the page that explains it.',
      'Activity groups events by day, with decisions standing out from routine syncs.',
      'Deleting a campaign is now in its “…” menu; the warning before it is sent is unchanged.',
      'Saving a setting shows “Saved” right beside the button.',
    ],
  },
  {
    id: '2026-12-16-zzz-overview-and-settings',
    date: '2026-12-16',
    title: 'A clearer Overview and Settings',
    points: [
      'The Overview opens on a short Summary: what you spent this month, which campaigns are running, and whether anything waits for your decision.',
      'Performance and Insights have their own views, one click away under the Overview heading.',
      'Settings opens on a list of everything you can change, with a search: try “password”, “invite” or “budget”.',
      'Every Settings page has an “All settings” link at the top, also on phones.',
    ],
  },
  {
    id: '2026-12-16-zz-business-setup-tutorial',
    date: '2026-12-16',
    title: 'A short setup tour',
    for: 'customers',
    points: [
      'Owners now get a short setup tour that walks them through describing their business, step by step.',
      'Skip any step that does not apply; change answers later in Settings → Business.',
    ],
  },
  {
    id: '2026-12-16-tidier-settings',
    date: '2026-12-16',
    title: 'Tidier Settings',
    points: [
      'Settings pages are shorter: on/off switches, and the longer explanations open from "Learn more".',
      'Your picture, name and email are on one Profile card.',
      'Pick light, dark or system mode with one click.',
      'In Business, the optional questions are folded away until you want them.',
    ],
  },
  {
    id: '2026-12-15-zzzzzzzzz-website-landing-pages',
    date: '2026-12-15',
    title: 'Landing pages for your website',
    for: 'customers',
    points: [
      'No products to sell? Landing pages can now be written for your website, using what your site says about your business.',
      'Download a page as an HTML file, or copy it into an HTML block on your own site, where it takes your site’s fonts and colours.',
    ],
  },
  {
    id: '2026-12-15-zzzzzzzz-new-look',
    date: '2026-12-15',
    title: 'A cleaner, sharper look',
    points: [
      'Crisp black-and-white design with clear type and figures that line up in columns.',
      'Blue marks links and where you are; green, red and yellow show how things are going.',
      'Tidier spacing, borders and page headings throughout, and the approval history is easier to read.',
    ],
  },
  {
    id: '2026-12-15-zzzzzzz-adnest-control',
    date: '2026-12-15',
    title: 'AdNest Control',
    for: 'customers',
    points: [
      'Settings → Autopilot is now AdNest Control: one list shows, in plain words, what AdNest does by itself and what waits for you.',
      'AdNest never removes a campaign by itself any more. It may spot one wasting money and ask, and only you can approve a removal.',
    ],
  },
  {
    id: '2026-12-15-zzzzzz-decision-history',
    date: '2026-12-15',
    title: 'Decision history',
    for: 'customers',
    points: [
      'Activity has a new Decision history tab: every approved or rejected change with why it was suggested, the campaign’s figures at the time, who decided and what Google Ads confirmed.',
      'For changes made in Google Ads, AdNest shows the campaign’s performance 7 and 30 days after, next to the same number of days before.',
      'It shows what happened after a change, not what the change caused: other things change too.',
    ],
  },
  {
    id: '2026-12-15-zzzzz-flight-plans',
    date: '2026-12-15',
    title: 'Flight Plans',
    for: 'customers',
    points: [
      'Campaigns AdNest plans for you are now Flight Plans: press “View Flight Plan” to review one like a media plan.',
      'Each choice (budget, bidding, location, landing page, keywords) shows why it was made and the evidence behind it, from your account and AdNest’s market research.',
      'A forecast shows what your own Google Ads searches say a click and a sale cost. Figures AdNest cannot know are marked unknown, never guessed.',
      'Edit, approve to create it paused, discard and launch work as before.',
    ],
  },
  {
    id: '2026-12-15-zzzz-money-flow',
    date: '2026-12-15',
    title: 'Money Flow',
    for: 'customers',
    points: [
      'Your Overview now follows your ad spend step by step to the results your business counts: purchases, leads, booked jobs or paying customers.',
      'The top tiles show those results too, based on the kind of business in your profile.',
      'Only steps with real figures are shown. Anything unknown is listed with how to connect it, never shown as zero.',
      'Subscription software is now a kind of business you can choose in your profile.',
    ],
  },
  {
    id: '2026-12-15-zzz-competitive-map',
    date: '2026-12-15',
    title: 'Competitive Map',
    for: 'customers',
    points: [
      'Your Overview now maps each keyword and search by how often competitors outrank you and what you pay per click.',
      'Filter by campaign or product, and select any point to see its evidence and what AdNest recommends.',
      'Every figure says whether Google reported it, AdNest worked it out, or it is an estimate. Figures nobody has stay unknown.',
    ],
  },
  {
    id: '2026-12-15-zz-market-intelligence',
    date: '2026-12-15',
    title: 'Market intelligence for your niche',
    for: 'customers',
    points: [
      'AdNest researches how businesses like yours compete in Google Search: what people search for, how competitors present themselves, seasons and Google Ads policies.',
      'Every point links the pages it came from and says whether it is a fact from a page or an inference.',
      'AdNest never guesses competitors’ spend or results.',
      'The research is saved on your Overview; it searches the web again only when you press Refresh.',
    ],
  },
  {
    id: '2026-12-15-radar',
    date: '2026-12-15',
    title: 'Opportunity Radar on your Overview',
    for: 'customers',
    points: [
      'The radar shows wasted spend, room to grow, tracking problems, budget limits and more in one place.',
      'Blips nearer the centre need you sooner; bigger ones matter more.',
      'Open one to see its numbers, why AdNest found it, what to do next and whether a change is already waiting for approval.',
      'Looking at the radar changes nothing in your account.',
    ],
  },
  {
    id: '2026-12-15-pulse',
    date: '2026-12-15',
    title: 'Your Overview is now your ads cockpit',
    for: 'customers',
    points: [
      'AdNest Pulse answers, in plain words: how your ads did last week, what changed, what worked, what needs attention, what AdNest recommends and what waits for your approval.',
      'New cards for Opportunity Radar, your campaign plans in flight, campaign health and what AdNest recently changed.',
      'Clicks and the detailed account audit moved to the Campaigns page.',
    ],
  },
  {
    id: '2026-12-15-ai-actions',
    date: '2026-12-15',
    title: 'The AI chat is now three buttons on Campaigns',
    for: 'customers',
    points: [
      'The AdNest AI chat is gone. Its work now starts from buttons at the top of the Campaigns page.',
      'Run AdNest analysis: AdNest reviews every campaign and proposes changes for your approval.',
      'Plan campaign: say in a sentence what it is for. The plan waits under Awaiting approval, and nothing reaches Google Ads until you approve.',
      'Landing pages: choose a product and preview the page ideas AdNest writes.',
    ],
  },
  {
    id: '2026-12-15-ad-groups',
    date: '2026-12-15',
    title: 'AdNest can pause and resume ad groups',
    for: 'customers',
    points: [
      'AdNest recommends pausing an ad group that is wasting money, or switching a paused one back on.',
      'It sees each ad group’s spend, clicks and conversions over the last 30 days.',
      'It never pauses the only running ad group in a campaign, and nothing changes until you approve.',
    ],
  },
  {
    id: '2026-12-14-zz-pause-ads',
    date: '2026-12-14',
    title: 'AdNest can pause and resume your ads',
    for: 'customers',
    points: [
      'AdNest recommends pausing an ad that is wasting money, or switching a paused one back on.',
      'It looks at each ad’s spend, clicks, conversions and Ad Strength over the last 30 days.',
      'It never pauses the only running ad in an ad group, and nothing changes until you approve.',
      'AdNest can rewrite a weak ad: it prepares a new version, checked by AdNest, and sends it for approval as a new paused ad. Your current ad keeps running until you choose to swap them.',
    ],
  },
  {
    id: '2026-12-14-your-google-scores',
    date: '2026-12-14',
    title: 'AdNest checks your Google scores',
    for: 'customers',
    points: [
      'AdNest reviews your optimization score, impression share and Ad Strength from your own account.',
      'It sees how much impression share each Search campaign loses to budget and to ad rank over the last 30 days.',
      'The figures update with each Google Ads sync.',
    ],
  },
  {
    id: '2026-12-14-read-my-website',
    date: '2026-12-14',
    title: 'AdNest can read your website',
    for: 'customers',
    points: [
      'In Settings → Business, save your website address and press “Read my website”.',
      'AdNest reads that one page, once, so the AI understands what you do. It does not follow links.',
      'Press “Read again” whenever your site changes.',
    ],
  },
  {
    id: '2026-12-13-approve-several',
    date: '2026-12-13',
    title: 'Approve several changes at once',
    points: [
      'Tick the changes you want, then approve them together.',
      'Each change is sent to Google Ads in turn. Anything you click while one is being applied waits in line.',
    ],
    for: 'customers',
  },
  {
    id: '2026-12-12-ready-to-approve',
    date: '2026-12-12',
    title: 'Autopilot gets ads and campaigns ready for you',
    for: 'customers',
    points: [
      'With Autopilot on, AdNest now keeps a new ad and a new campaign ready for you to approve or reject, whenever it has something to write about.',
      'Nothing is created until you approve it, and a new ad or campaign always starts paused.',
      'Choose what it writes, and how often, under Settings, Autopilot.',
    ],
  },
  {
    id: '2026-12-12-new-design',
    date: '2026-12-12',
    title: 'A brighter, clearer AdNest',
    points: [
      'New colours in light and dark: blue for what you can press, green for approve, red for reject and problems, and yellow for worth a look.',
      'The menu now shows each page’s name beside its icon, and text and buttons are larger.',
      'The Overview starts with what needs your attention and what is waiting for a decision.',
    ],
  },
  {
    id: '2026-12-10-no-conversion-tracking',
    date: '2026-12-10',
    title: 'Campaigns without conversion tracking',
    for: 'customers',
    points: [
      'When you edit a planned campaign, you can choose “No conversion tracking” and say whether it is for traffic or awareness.',
      'Traffic campaigns bid for clicks. Awareness campaigns aim for the top of the search results, up to the most you set for a click.',
      'These campaigns can be switched on without conversion tracking, and are judged by impressions, clicks, click rate, cost per click and spend.',
    ],
  },
  {
    // "two-tabs" sorts after the day's other note, so it counts as the newer one.
    id: '2026-12-04-two-tabs',
    date: '2026-12-04',
    title: 'Two tabs on the Campaigns page',
    for: 'customers',
    points: [
      '“In Google Ads” lists the campaigns you already have, with their figures, under Running and Paused. Deleted campaigns are no longer listed.',
      '“Awaiting approval” holds everything waiting for a decision: changes to approve or reject, and planned campaigns not created yet.',
      'Each tab shows how many it holds. Links from emails, the bell and the Overview open the right tab.',
    ],
  },
  {
    id: '2026-12-04-delete-campaigns',
    date: '2026-12-04',
    title: 'Delete campaigns that waste money',
    for: 'customers',
    points: [
      'Every campaign on the Campaigns page now has a Delete button. The deletion waits under “Ready to approve” until an owner approves it.',
      'AdNest finds campaigns that are wasting money. It proposes deleting only those that spent on at least 100 clicks in 30 days and brought no sales or leads while tracking was recording.',
      'In Settings → Autopilot you can let Autopilot delete such campaigns on its own, at most one a day, and choose whether it may only pick campaigns AdNest created.',
      'Deleting is permanent in Google Ads. To stop a campaign for now, pause it instead.',
    ],
  },
  {
    id: '2026-12-03-zapier',
    date: '2026-12-03',
    title: 'Connect your other tools with Zapier',
    for: 'customers',
    points: [
      'Send leads, sales, bookings, expenses and stock from the tools you already use to AdNest. To connect, add an AdNest step in Zapier, sign in to AdNest and press Allow: there is no key or password to copy.',
      'Owners see each Zapier connection in Settings, under Connections, and can end one at any time. The AdNest app in Zapier is by invitation for now; ask us for yours.',
      'Zapier can tell your other tools when a campaign is created, paused or resumed, when a budget changes, and when AdNest has an alert or a recommendation.',
      'Zapier only passes information along. It can never approve or change anything in Google Ads.',
    ],
  },
  {
    id: '2026-12-03-simpler-campaigns',
    date: '2026-12-03',
    title: 'A simpler Campaigns page',
    for: 'customers',
    points: [
      'Campaigns are now in three groups: ready to approve, needs attention before approving, and already in Google Ads.',
      'You approve and reject changes on the Campaigns page now, under “Ready to approve”. The Approvals page is gone; its history is on the Activity page, under “Approval history”.',
      'Each campaign is one short row: what it costs a day, what it spent, its clicks and its sales or leads. The month’s totals are on the Overview.',
      'Campaigns AdNest planned for you are listed here too. Press “View plan” to see the keywords, ads and checks behind one, and what to fix before it can be approved.',
      'The products list is no longer shown. To plan a new campaign, go to Create, then New campaign.',
    ],
  },
  {
    id: '2026-12-03-funds-warning',
    date: '2026-12-03',
    title: 'A warning when your ads stop for lack of funds',
    for: 'customers',
    points: [
      'The Overview now tells you when your ads have stopped showing for two days, so you can check your payments in Google Ads.',
      'If your Google Ads account has an account budget, AdNest warns you when it is running low and when it is used up.',
      'You are also told if Google suspends or cancels the account.',
    ],
  },
  {
    id: '2026-12-03-conversions-by-origin',
    date: '2026-12-03',
    title: 'See which conversions came from AdNest’s campaigns',
    for: 'customers',
    points: [
      'Once AdNest has created a campaign for you, the Overview shows its conversions apart from those of your other campaigns.',
      'Campaigns AdNest created are marked “AdNest” in the Campaign performance table.',
    ],
  },
  {
    id: '2026-12-02-overview-graphs',
    date: '2026-12-02',
    title: 'Graphs on your Overview',
    for: 'customers',
    points: [
      'Spend history shows what your campaigns spent in each of the last six months.',
      'Campaign performance is now a graph coloured by campaign. Switch it between spend, clicks and conversions, by day, week or month.',
      'Press a column, or use the arrows beside the date, to see that day, week or month in detail.',
      'The figures at the top of the page now show their trend at a glance.',
    ],
  },
];

/**
 * The notes a person has not seen yet, newest first: newer than the last one they closed
 * (`seen`, a note's id, or null if they never closed one), dated after the day their account
 * was created (someone new is not greeted with old news), and meant for their role.
 */
export function unseenNotes(
  notes: ReleaseNote[],
  { seen, accountCreated, role }: { seen: string | null; accountCreated: string; role: Role },
): ReleaseNote[] {
  const createdDay = accountCreated.slice(0, 10);
  const audience = role === 'admin' ? 'admins' : 'customers';
  return notes
    .filter(
      (note) =>
        (seen === null || note.id > seen) &&
        note.date > createdDay &&
        (note.for === undefined || note.for === audience),
    )
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}
