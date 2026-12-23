"use client";

import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Copy,
  GripVertical,
  Image,
  type LucideIcon,
  Minus,
  MousePointerClick,
  MoveVertical,
  Trash2,
  Type,
} from "lucide-react";
import { type DragEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { type EmailImages, screenHtml } from "@/modules/emails/email-images";
import {
  EMAIL_BODY_CLASS,
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/modules/emails/rich-text-editor";
import { type AskField, BlockSettings } from "./block-settings";
import {
  type Block,
  type BlockType,
  blockHtml,
  blocksAt,
  copyBlock,
  findBlock,
  insertBlock,
  moveBlock,
  newBlock,
  PAGE_WIDTH,
  type Place,
  removeBlock,
  samePlace,
  stepBlock,
  type TextBlock,
  updateBlock,
} from "./blocks";
import type { EmailTemplatesPort } from "./port";

const PALETTE: readonly { type: BlockType; icon: LucideIcon }[] = [
  { type: "text", icon: Type },
  { type: "image", icon: Image },
  { type: "button", icon: MousePointerClick },
  { type: "divider", icon: Minus },
  { type: "spacer", icon: MoveVertical },
  { type: "columns", icon: Columns2 },
];

type Dragged = { type: BlockType; id?: string };
type Spot = { place: Place; index: number };

/**
 * The layout of a message: blocks are added from the palette and moved by dragging, with the
 * arrow buttons, or with the arrow keys on the handle.
 */
export function BlockEditor({
  port,
  images,
  blocks,
  editor,
  onChange,
  onTextFocus,
  onTyped,
  onAskField,
}: {
  port: EmailTemplatesPort;
  images: EmailImages;
  blocks: readonly Block[];
  /** Always the text block last worked in, for the toolbar. */
  editor: RefObject<RichTextEditorHandle | null>;
  onChange: (change: (blocks: readonly Block[]) => Block[]) => void;
  onTextFocus: (isText: boolean) => void;
  onTyped: (text: string) => void;
  onAskField: AskField;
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: a move is a change of the blocks.
  useEffect(() => {
    const id = focusNext.current;
    focusNext.current = null;
    if (id) root.current?.querySelector<HTMLElement>(`[data-handle="${id}"]`)?.focus();
  }, [blocks]);

  const nameOf = (type: BlockType) => t(`modules.templates.blocks.${type}`);
  function sayPlace(next: readonly Block[], id: string) {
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
  function move(id: string, change: (blocks: readonly Block[]) => Block[]) {
    focusNext.current = id;
    sayPlace(change(blocks), id);
    onChange(change);
  }
  function add(type: BlockType, at?: Spot) {
    const block = newBlock(type, {
      text: t("modules.templates.blocks.sampleText"),
      button: t("modules.templates.blocks.sampleButton"),
    });
    // After the chosen block, in the same column; columns go beside the whole row.
    const inside = type === "columns" && chosen?.place ? chosen.place : null;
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
  function choose(block: Block | null) {
    setChosenId(block?.id ?? null);
    if (block?.type !== "text") {
      editor.current = null;
      onTextFocus(false);
    }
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
  const canDrop = (place: Place) => dragged !== null && !(dragged.type === "columns" && place);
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

  const list = (place: Place, entries: readonly Block[]): ReactNode => (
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

  const frame = (block: Block, place: Place, index: number, count: number): ReactNode => {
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
                move(block.id, (current) => stepBlock(current, block.id, step));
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
          <div
            className="flex flex-wrap"
            style={{ padding: block.padding, backgroundColor: block.background || undefined }}
          >
            <button
              type="button"
              className="w-full text-left text-xs text-text-muted"
              onClick={() => choose(block)}
            >
              {name}
            </button>
            {block.columns.map((column, at) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
                key={at}
                className="min-w-0 flex-1 px-1"
              >
                {list({ columns: block.id, column: at }, column)}
              </div>
            ))}
          </div>
        ) : block.type === "text" ? (
          <TextView
            block={block}
            images={images}
            label={
              place
                ? t("modules.templates.blocks.columnText", {
                    column: place.column + 1,
                    position: index + 1,
                  })
                : t("modules.templates.blocks.textAt", { position: index + 1 })
            }
            onFocus={(handle) => {
              editor.current = handle;
              onTextFocus(true);
            }}
            onChange={(html) =>
              onChange((current) => {
                const found = findBlock(current, block.id)?.block;
                return found ? updateBlock(current, { ...found, html } as Block) : [...current];
              })
            }
            onTyped={onTyped}
          />
        ) : (
          <button
            type="button"
            aria-label={t("modules.templates.blocks.choose", { name })}
            className="block w-full cursor-pointer"
            onClick={() => choose(block)}
          >
            {block.type === "image" && !block.imageId ? (
              <span
                className="flex h-32 items-center justify-center bg-surface-muted text-text-muted"
                aria-hidden
              >
                <Image className="size-8" />
              </span>
            ) : (
              <Shown html={blockHtml(block)} images={images} />
            )}
          </button>
        )}
      </div>
    );
    function step(by: 1 | -1) {
      move(block.id, (current) => stepBlock(current, block.id, by));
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
        {PALETTE.map(({ type, icon: Icon }) => (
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
      <div className="min-w-0 flex-1">
        <section
          aria-label={t("modules.templates.blocks.canvas")}
          className="mx-auto min-h-[65vh] bg-white pt-8 text-[#222222] shadow-sm"
          style={{ maxWidth: PAGE_WIDTH, fontFamily: "Verdana, Arial, sans-serif", fontSize: 13 }}
        >
          {list(null, blocks)}
        </section>
      </div>
      <div className="sticky top-16 w-64 shrink-0">
        {chosen ? (
          <BlockSettings
            key={chosen.block.id}
            port={port}
            block={chosen.block}
            onAskField={onAskField}
            onChange={(change) =>
              onChange((current) => {
                const found = findBlock(current, chosen.block.id);
                return found ? updateBlock(current, change(found.block)) : [...current];
              })
            }
          />
        ) : (
          <p className="text-sm text-text-muted">{t("modules.templates.blocks.chooseHint")}</p>
        )}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

function DropLine({ isShown }: { isShown: boolean }) {
  return isShown ? <div aria-hidden className="h-1 bg-primary" /> : null;
}

function TextView({
  block,
  images,
  label,
  onFocus,
  onChange,
  onTyped,
}: {
  block: TextBlock;
  images: EmailImages;
  label: string;
  onFocus: (editor: RichTextEditorHandle | null) => void;
  onChange: (html: string) => void;
  onTyped: (text: string) => void;
}) {
  const handle = useRef<RichTextEditorHandle>(null);
  return (
    <div
      style={{
        padding: block.padding,
        textAlign: block.align,
        backgroundColor: block.background || undefined,
      }}
    >
      <RichTextEditor
        ref={handle}
        label={label}
        initial={block.html}
        images={images}
        className="min-h-6 outline-none"
        onFocus={() => onFocus(handle.current)}
        onChange={onChange}
        onTyped={onTyped}
      />
    </div>
  );
}

/** A block that is not edited in place, as it will look. */
function Shown({ html, images }: { html: string; images: EmailImages }) {
  const root = useRef<HTMLSpanElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new HTML has new images to load.
  useEffect(() => {
    if (root.current) images.show(root.current);
  }, [html, images]);
  return (
    <span
      ref={root}
      inert
      className={`${EMAIL_BODY_CLASS} block`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: rebuilt from the allowlist.
      dangerouslySetInnerHTML={{ __html: screenHtml(html) }}
    />
  );
}
