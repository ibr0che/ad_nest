import { Button } from '@/components/ui/button';

export const PAGE_SIZE = 25;

/** Previous/next paging for list endpoints that return `{ data, total }`. */
export function Pagination({
  offset,
  total,
  pageSize = PAGE_SIZE,
  onChange,
}: {
  offset: number;
  total: number;
  pageSize?: number;
  onChange: (offset: number) => void;
}) {
  if (total <= pageSize) return null;
  const from = offset + 1;
  const to = Math.min(offset + pageSize, total);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground tabular-nums">
        {from}–{to} of {total}
      </p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - pageSize))}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={to >= total}
          onClick={() => onChange(offset + pageSize)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
