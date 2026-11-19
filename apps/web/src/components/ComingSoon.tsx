import { ClockIcon } from 'lucide-react';
import { PageHeader } from './PageHeader';
import { EmptyState } from './states';

/** Placeholder for sections that are planned but not built yet. */
export function ComingSoon({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState
        icon={<ClockIcon className="size-8 text-muted-foreground" aria-hidden />}
        title="Coming soon"
        description={`${title} is not available yet. There is nothing to set up here for now.`}
      />
    </>
  );
}
