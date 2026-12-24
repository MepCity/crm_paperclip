"use client";

import { ArrowDown, ArrowUp, Copy, GripVertical, type LucideIcon, Trash2 } from "lucide-react";
import {
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type BlockNode,
  blocksAt,
  copyBlock,
  findBlock,
  insertBlock,
  moveBlock,
  type Place,
  removeBlock,
  samePlace,
  stepBlock,
  updateBlock,
} from "./block-list";

type Dragged = { type: string; id?: string };
type Spot = { place: Place; index: number };

export interface BlockView {
  place: Place;
  index: number;
  /** Makes this the block whose settings show. */
  choose: () => void;
}

/**
 * A layout of blocks: they are added from the palette and moved by dragging, with the arrow
 * buttons, or with the arrow keys on the handle. What a block looks like and what can be set on
 * it is the caller's.
 */
export function BlockStage<B extends BlockNode>({
  blocks,
  palette,
  nameOf,
  create,
  onChange,
  onChoose,
  canPlace = () => true,
  isMarked,
  chosenId: givenId,
  label,
  style,
  className = "",
  columnsStyle,
  children,
  settings,
  noSettings,
}: {
  blocks: readonly B[];
  palette: readonly { type: B["type"]; icon: LucideIcon }[];
  nameOf: (type: B["type"]) => string;
  create: (type: B["type"]) => B;
  onChange: (change: (blocks: readonly B[]) => B[], what?: string) => void;
  onChoose?: (block: B | null) => void;
  /** Whether a block of the type may lie in the place; columns never lie in columns. */
  canPlace?: (type: B["type"], place: Place) => boolean;
  /** Blocks with something wrong in them. */
  isMarked?: (block: B) => boolean;
  /** Chooses a block from outside, each time it changes. */
  chosenId?: string | null;
  label: string;
  style: CSSProperties;
  className?: string;
  columnsStyle: (block: B) => CSSProperties;
  /** What a block that is not columns shows. */
  children: (block: B, view: BlockView) => ReactNode;
  settings: (block: B, change: (change: (block: B) => B, what?: string) => void) => ReactNode;
  /** Beside the page while no block is chosen. */
  noSettings?: ReactNode;
}) {
  const t = useUiTranslations();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The handle that keeps the focus after its block moved. */
  const focusNext = useRef<string | null>(null);
  const chosen = chosenId ? findBlock(blocks, chosenId) : null;
  const fits = (type: B["type"], place: Place) =>
    !(type === "columns" && place) && canPlace(type, place);

  useEffect(() => {
    if (!givenId) return;
    setChosenId(givenId);
    root.current
      ?.querySelector<HTMLElement>(`[data-block-id="${givenId}"]`)
      ?.scrollIntoView?.({ block: "center" });
  }, [givenId]);

  const isPageOnly = (type: B["type"]) => !canPlace(type, { columns: "", column: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a move is a change of the blocks.
  useEffect(() => {
    const id = focusNext.current;
    focusNext.current = null;
    if (id) root.current?.querySelector<HTMLElement>(`[data-handle="${id}"]`)?.focus();
  }, [blocks]);

  function sayPlace(next: readonly B[], id: string) {
    const found = findBlock(next, id);
    if (!found) return;
    const count = blocksAt(next, found.place).length;
    const values = { name: nameOf(found.block.type), position: found.index + 1, count };
    setSaid(
      found.place
        ? t("modules.templates.blocks.movedToColumn", {
            ...values,
            column: found.place.column + 1,
          })
        : t("modules.templates.blocks.moved", values),
    );
  }
  function move(id: string, change: (blocks: readonly B[]) => B[]) {
    focusNext.current = id;
    sayPlace(change(blocks), id);
    onChange(change);
  }
  function add(type: B["type"], at?: Spot) {
    const block = create(type);
    // After the chosen block, in the same column; columns go beside the whole row.
    const inside = chosen?.place && !fits(type, chosen.place) ? chosen.place : null;
    const beside = inside ? findBlock(blocks, inside.columns) : chosen;
    const { place, index } =
      at ??
      (beside
        ? { place: beside.place, index: beside.index + 1 }
        : { place: null, index: blocks.length });
    onChange((current) => insertBlock(current, block, place, index));
    choose(block);
    setSaid(t("modules.templates.blocks.added", { name: nameOf(type) }));
  }
  function choose(block: B | null) {
    setChosenId(block?.id ?? null);
    onChoose?.(block);
  }
  function drop() {
    if (dragged && spot) {
      const { id, type } = dragged;
      if (id) move(id, (current) => moveBlock(current, id, spot.place, spot.index));
      else add(type, spot);
    }
    setDragged(null);
    setSpot(null);
  }
  const canDrop = (place: Place) => dragged !== null && fits(dragged.type, place);
  function over(event: DragEvent, next: Spot) {
    if (!canDrop(next.place)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = dragged?.id ? "move" : "copy";
    if (spot?.index !== next.index || !samePlace(spot.place, next.place)) setSpot(next);
  }
  const startDrag = (event: DragEvent, what: Dragged) => {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = what.id ? "move" : "copy";
    // Firefox starts no drag without data.
    event.dataTransfer.setData("text/plain", nameOf(what.type));
    setDragged(what);
  };
  const endDrag = () => {
    setDragged(null);
    setSpot(null);
  };

  const list = (place: Place, entries: readonly B[]): ReactNode => (
    // biome-ignore lint/a11y/noStaticElementInteractions: the drop target of a drag; the keyboard uses the handles.
    <div
      className={entries.length === 0 ? "min-h-16" : "min-h-4 pb-2"}
      onDragOver={(event) => over(event, { place, index: entries.length })}
    >
      {entries.length === 0 ? (
        <p className="border border-dashed border-border p-4 text-center text-sm text-text-muted">
          {t("modules.templates.blocks.empty")}
        </p>
      ) : null}
      {entries.map((block, index) => (
        <div key={block.id}>
          <DropLine
            isShown={spot !== null && samePlace(spot.place, place) && spot.index === index}
          />
          {frame(block, place, index, entries.length)}
        </div>
      ))}
      <DropLine
        isShown={spot !== null && samePlace(spot.place, place) && spot.index === entries.length}
      />
    </div>
  );

  const frame = (block: B, place: Place, index: number, count: number): ReactNode => {
    const name = nameOf(block.type);
    const isFirst = place === null && index === 0;
    const isLast = place === null && index === count - 1;
    return (
      // biome-ignore lint/a11y/useSemanticElements: a group of controls, not form fields.
      <div
        role="group"
        aria-label={t("modules.templates.blocks.position", { name, position: index + 1, count })}
        data-block-id={block.id}
        className={`relative outline-1 ${
          block.id === chosenId
            ? "outline-primary outline-solid"
            : isMarked?.(block)
              ? "outline-danger outline-solid"
              : "outline-border hover:outline-dashed"
        } ${dragged?.id === block.id ? "opacity-40" : ""}`}
        onFocusCapture={(event) => {
          // The innermost block is the chosen one.
          const at = (event.target as Element).closest("[data-block-id]");
          if (at === event.currentTarget && chosenId !== block.id) choose(block);
        }}
        onDragOver={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const after = event.clientY > box.top + box.height / 2;
          over(event, { place, index: after ? index + 1 : index });
        }}
      >
        {block.id === chosenId ? (
          <div className="absolute right-0 bottom-full z-10 flex items-center border border-border bg-surface">
            <button
              type="button"
              draggable
              data-handle={block.id}
              aria-label={t("modules.templates.blocks.drag", { name })}
              title={t("modules.templates.blocks.dragHint")}
              className="cursor-grab p-1 focus-visible:outline-2 focus-visible:outline-primary"
              onDragStart={(event) => startDrag(event, { type: block.type, id: block.id })}
              onDragEnd={endDrag}
              onKeyDown={(event) => {
                const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : null;
                if (!step) return;
                event.preventDefault();
                move(block.id, (current) => stepBlock(current, block.id, step, isPageOnly));
              }}
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
            {(
              [
                [ArrowUp, "moveUp", isFirst, () => step(-1)],
                [ArrowDown, "moveDown", isLast, () => step(1)],
                [
                  Copy,
                  "duplicate",
                  false,
                  () => {
                    const copy = copyBlock(block);
                    onChange((current) => insertBlock(current, copy, place, index + 1));
                    choose(copy);
                  },
                ],
                [
                  Trash2,
                  "remove",
                  false,
                  () => {
                    onChange((current) => removeBlock(current, block.id));
                    choose(null);
                    setSaid(t("modules.templates.blocks.removed", { name }));
                  },
                ],
              ] as const
            ).map(([Icon, label, isDisabled, act]) => (
              <Button
                key={label}
                variant="ghost"
                size="compact"
                className="p-1"
                aria-label={t(`modules.templates.blocks.${label}`, { name })}
                isDisabled={isDisabled}
                onPress={act}
              >
                <Icon className="size-4" aria-hidden />
              </Button>
            ))}
          </div>
        ) : null}
        {block.type === "columns" ? (
          <div className="flex flex-wrap" style={columnsStyle(block)}>
            <button
              type="button"
              className="w-full text-left text-xs text-text-muted"
              onClick={() => choose(block)}
            >
              {name}
            </button>
            {columnLists(block).map((column, at) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
                key={at}
                className="min-w-0 flex-1 px-1"
              >
                {list({ columns: block.id, column: at }, column)}
              </div>
            ))}
          </div>
        ) : (
          children(block, { place, index, choose: () => choose(block) })
        )}
      </div>
    );
    function step(by: 1 | -1) {
      move(block.id, (current) => stepBlock(current, block.id, by, isPageOnly));
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ends a drag that is dropped anywhere here.
    <div
      ref={root}
      className="mt-4 flex items-start gap-6"
      onDrop={(event) => {
        if (!dragged) return;
        event.preventDefault();
        drop();
      }}
    >
      <section
        aria-label={t("modules.templates.blocks.palette")}
        className="sticky top-16 w-40 shrink-0 space-y-2"
      >
        <h3 className="font-semibold">{t("modules.templates.blocks.palette")}</h3>
        {palette.map(({ type, icon: Icon }) => (
          <button
            key={type}
            type="button"
            draggable
            aria-label={t("modules.templates.blocks.add", { name: nameOf(type) })}
            className="flex w-full cursor-grab items-center gap-2 rounded-md border border-border bg-surface p-2 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => add(type)}
            onDragStart={(event) => startDrag(event, { type })}
            onDragEnd={endDrag}
          >
            <Icon className="size-4" aria-hidden />
            {nameOf(type)}
          </button>
        ))}
      </section>
      <div className="min-w-0 flex-1 overflow-x-auto pb-4">
        <section
          aria-label={label}
          data-paper
          className={`mx-auto bg-white shadow-sm ${className}`}
          style={style}
        >
          {list(null, blocks)}
        </section>
      </div>
      <div className="sticky top-16 w-64 shrink-0">
        {chosen
          ? settings(chosen.block, (change, what) =>
              onChange((current) => {
                const found = findBlock(current, chosen.block.id);
                return found ? updateBlock(current, change(found.block)) : [...current];
              }, what),
            )
          : (noSettings ?? (
              <p className="text-sm text-text-muted">{t("modules.templates.blocks.chooseHint")}</p>
            ))}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

const columnLists = (block: BlockNode) =>
  (block as unknown as { columns: readonly (readonly never[])[] }).columns;

function DropLine({ isShown }: { isShown: boolean }) {
  return isShown ? <div aria-hidden className="h-1 bg-primary" /> : null;
}
