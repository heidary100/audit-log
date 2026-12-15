import { cn } from '../../lib/utils.js';

function SkeletonBar({ className }: { readonly className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'h-3.5 animate-pulse rounded-md bg-muted motion-reduce:animate-none',
        className,
      )}
    />
  );
}

/** Layout-matching table placeholder while audit events load. */
export function TableSkeleton() {
  return (
    <div
      data-testid="table-skeleton"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="border-b border-border bg-surface-elevated px-4 py-3">
        <div className="grid grid-cols-5 gap-4">
          <SkeletonBar className="w-24" />
          <SkeletonBar className="w-20" />
          <SkeletonBar className="w-16" />
          <SkeletonBar className="w-24" />
          <SkeletonBar className="w-28" />
        </div>
      </div>
      <div className="divide-y divide-border/70">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="grid grid-cols-5 items-center gap-4 px-4 py-3.5">
            <SkeletonBar className="w-32" />
            <SkeletonBar className="w-20" />
            <SkeletonBar className="h-5 w-16 rounded-full" />
            <SkeletonBar className="w-24" />
            <SkeletonBar className="w-36" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Layout-matching two-column card placeholder while an event detail loads. */
export function DetailSkeleton() {
  return (
    <div data-testid="detail-skeleton" className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-5">
        <SkeletonBar className="h-5 w-48" />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <SkeletonBar className="w-full" />
          <SkeletonBar className="w-4/5" />
          <SkeletonBar className="w-3/4" />
          <SkeletonBar className="w-2/3" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {[0, 1].map((card) => (
          <div key={card} className="rounded-xl border border-border bg-card p-5">
            <SkeletonBar className="h-4 w-32" />
            <div className="mt-3 space-y-2.5">
              <SkeletonBar className="w-5/6" />
              <SkeletonBar className="w-2/3" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Layout-matching placeholder while a batch result loads. */
export function BatchSkeleton() {
  return (
    <div data-testid="batch-skeleton" className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-5">
        <SkeletonBar className="h-5 w-40" />
        <SkeletonBar className="mt-3 w-3/4" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[0, 1, 2, 3, 4].map((tile) => (
          <div key={tile} className="rounded-xl border border-border bg-card p-4">
            <SkeletonBar className="w-16" />
            <SkeletonBar className="mt-3 h-6 w-12" />
          </div>
        ))}
      </div>
    </div>
  );
}
