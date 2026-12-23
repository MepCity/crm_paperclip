import type { Block } from "./blocks";

/** The shape of a layout, without its words. */
export function LayoutThumbnail({ blocks }: { blocks: readonly Block[] }) {
  return (
    <span aria-hidden className="flex flex-col gap-2">
      {blocks.map((block) => (
        <Shape key={block.id} block={block} />
      ))}
    </span>
  );
}

function Shape({ block }: { block: Block }) {
  switch (block.type) {
    case "columns":
      return (
        <span className="flex gap-2">
          {block.columns.map((column, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
            <span key={index} className="flex-1">
              <LayoutThumbnail blocks={column} />
            </span>
          ))}
        </span>
      );
    case "image":
      return <span className={`block bg-border ${block.width > 300 ? "h-16" : "h-10"}`} />;
    case "button":
      return <span className="mx-auto block h-4 w-16 rounded-sm bg-primary" />;
    case "divider":
      return <span className="block h-px bg-border" />;
    case "spacer":
      return <span className="block h-2" />;
    case "text":
      return block.background ? (
        <span className="block h-6 border border-border" style={{ background: block.background }} />
      ) : (
        <span className="block space-y-1">
          {[1, 2, 3].map((line) => (
            <span key={line} className="block h-1 bg-border" />
          ))}
        </span>
      );
  }
}
