import type { ReactNode } from 'react';
import { usePageTitle } from '@/hooks/usePageTitle';

/** `id`: an anchor so other sites can link to the section (e.g. /privacy#delete-your-data). */
export type ContentSection = { heading: string; body: ReactNode; id?: string };

/**
 * A page of plain reading: About, Contact and the policies. One h1, then an h2 per section,
 * at a line length that is comfortable to read.
 */
export function ContentPage({
  title,
  intro,
  updated,
  sections,
  children,
}: {
  title: string;
  intro?: ReactNode;
  /** For the policies: when the text last changed. */
  updated?: string;
  sections?: ContentSection[];
  children?: ReactNode;
}) {
  usePageTitle(title);
  return (
    <article className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-8 sm:py-14">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h1>
        {updated ? (
          <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
        ) : null}
        {intro ? (
          <div className="mt-4 space-y-3 text-pretty text-muted-foreground">{intro}</div>
        ) : null}
      </div>
      {sections?.map(({ heading, body, id }) => (
        <section key={heading} id={id} className="mb-8 scroll-mt-24">
          <h2 className="mb-2 text-lg font-semibold tracking-tight">{heading}</h2>
          <div className="space-y-3 text-sm leading-relaxed text-pretty [&_a]:font-medium [&_a]:underline [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
            {body}
          </div>
        </section>
      ))}
      {children}
    </article>
  );
}
