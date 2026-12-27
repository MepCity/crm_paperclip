import "@/components/parts.css";

const HEAD_WIDTHS = ["64%", "56%", "72%", "52%", "60%", "48%"] as const;
const ROW_WIDTHS = [
  ["78%", "62%", "84%", "56%", "68%", "44%"],
  ["66%", "74%", "58%", "70%", "52%", "62%"],
  ["82%", "54%", "76%", "64%", "72%", "48%"],
  ["70%", "68%", "60%", "78%", "50%", "58%"],
  ["74%", "58%", "80%", "52%", "66%", "54%"],
  ["62%", "72%", "66%", "60%", "76%", "46%"],
  ["80%", "60%", "70%", "68%", "54%", "60%"],
  ["68%", "76%", "62%", "58%", "70%", "50%"],
  ["76%", "56%", "74%", "66%", "60%", "52%"],
  ["64%", "70%", "68%", "54%", "72%", "48%"],
] as const;

const BAR =
  "crm-skeleton relative block h-(--size-list-skeleton-bar) overflow-hidden rounded-full bg-(--color-list-skeleton-bar)";

/** Placeholder chrome and table rows shown until the first page of a module list arrives. */
export function ListSkeleton() {
  return (
    <div className="module-list-page min-h-full" aria-hidden="true" data-list-skeleton="">
      <div
        className="flex h-(--size-list-tab-height) items-center gap-3 border-b border-panel-border"
        data-view-tab-strip=""
      >
        <span className={`${BAR} w-24`} />
        <span className={`${BAR} w-20`} />
      </div>
      <div
        className="flex h-(--size-list-toolbar-height) items-center justify-between gap-3"
        data-list-toolbar=""
        data-part="skeleton-toolbar"
      >
        <div className="flex items-center gap-3">
          <span className={`${BAR} w-16`} />
          <span className={`${BAR} w-14`} />
          <span className={`${BAR} w-28`} />
        </div>
        <div className="flex items-center gap-2">
          <span className={`${BAR} w-28`} />
          <span className={`${BAR} w-9`} />
        </div>
      </div>
      <div className="module-list-body">
        <div className="module-list-table-host">
          <div
            data-part="card"
            className="relative flex max-h-full min-h-0 max-w-full flex-col overflow-hidden rounded-md border border-panel-border bg-surface"
          >
            <div
              data-part="skeleton-head"
              className="grid h-(--size-list-header-height) shrink-0 grid-cols-6 items-center gap-6 border-b-(length:--size-list-header-border) border-b-panel-border px-6"
            >
              {HEAD_WIDTHS.map((width, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder columns
                <span key={index} className={BAR} style={{ width }} />
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {ROW_WIDTHS.map((widths, rowIndex) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
                  key={rowIndex}
                  data-part="skeleton-row"
                  className="box-border grid h-(--size-list-skeleton-row-pitch) grid-cols-6 items-center gap-6 border-b border-b-row-separator px-6 last:border-b-0"
                >
                  {widths.map((width, colIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder cells
                    <span key={colIndex} className={BAR} style={{ width }} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
