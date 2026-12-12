import type { ReactNode } from 'react';
import { CircleAlertIcon, InboxIcon, LoaderCircleIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/format';

/** Centered spinner for whole-page waits (session restore, redirects). */
export function FullPageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex min-h-svh flex-col items-center justify-center gap-3 text-muted-foreground"
    >
      <LoaderCircleIcon className="size-6 animate-spin" aria-hidden />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

/** Placeholder rows shown while a data view loads. */
export function LoadingState({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3 py-2">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-9 w-full" />
      ))}
    </div>
  );
}

type MessageProps = {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
};

function Message({ title, description, icon, action }: MessageProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input px-6 py-12 text-center">
      {icon ? (
        <span className="icon-chip mb-1 flex size-14 items-center justify-center rounded-xl">
          {icon}
        </span>
      ) : null}
      <p className="font-heading text-lg font-semibold">{title}</p>
      {description ? (
        <p className="max-w-sm text-sm text-pretty text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function EmptyState(props: Omit<MessageProps, 'icon'> & { icon?: ReactNode }) {
  return (
    <Message
      {...props}
      icon={props.icon ?? <InboxIcon className="size-8 text-muted-foreground" aria-hidden />}
    />
  );
}

export function ErrorState({
  error,
  onRetry,
  title = 'Could not load this',
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div role="alert">
      <Message
        title={title}
        description={errorMessage(error)}
        icon={<CircleAlertIcon className="warning-icon size-8" aria-hidden />}
        action={
          onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

type QueryLike<T> = {
  data: T | undefined;
  error: unknown;
  isPending: boolean;
  isError: boolean;
  refetch: () => unknown;
};

/**
 * Renders the loading, error and empty states for a query, and the content otherwise.
 * Every data view goes through this so no state is forgotten.
 */
export function DataState<T>({
  query,
  isEmpty,
  empty,
  loadingRows,
  children,
}: {
  query: QueryLike<T>;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; description?: string };
  loadingRows?: number;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <LoadingState rows={loadingRows} />;
  if (query.isError || query.data === undefined) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (isEmpty?.(query.data)) {
    return (
      <EmptyState title={empty?.title ?? 'Nothing here yet'} description={empty?.description} />
    );
  }
  return <>{children(query.data)}</>;
}
