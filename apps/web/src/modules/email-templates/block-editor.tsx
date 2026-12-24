"use client";

import {
  Columns2,
  Image,
  type LucideIcon,
  Minus,
  MousePointerClick,
  MoveVertical,
  Type,
} from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { type EmailImages, screenHtml } from "@/modules/emails/email-images";
import {
  EMAIL_BODY_CLASS,
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/modules/emails/rich-text-editor";
import { type AskField, BlockSettings } from "./block-settings";
import { BlockStage } from "./block-stage";
import {
  type Block,
  type BlockType,
  blockHtml,
  findBlock,
  newBlock,
  PAGE_WIDTH,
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

/** The layout of a message. */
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
  const nameOf = (type: BlockType) => t(`modules.templates.blocks.${type}`);
  return (
    <BlockStage<Block>
      blocks={blocks}
      palette={PALETTE}
      nameOf={nameOf}
      create={(type) =>
        newBlock(type, {
          text: t("modules.templates.blocks.sampleText"),
          button: t("modules.templates.blocks.sampleButton"),
        })
      }
      onChange={onChange}
      onChoose={(block) => {
        if (block?.type === "text") return;
        editor.current = null;
        onTextFocus(false);
      }}
      label={t("modules.templates.blocks.canvas")}
      className="min-h-[65vh] pt-8 text-[#222222]"
      style={{ maxWidth: PAGE_WIDTH, fontFamily: "Verdana, Arial, sans-serif", fontSize: 13 }}
      columnsStyle={({ padding, background }) => ({
        padding,
        backgroundColor: background || undefined,
      })}
      settings={(block, change) => (
        <BlockSettings
          key={block.id}
          port={port}
          block={block}
          onAskField={onAskField}
          onChange={change}
        />
      )}
    >
      {(block, { place, index, choose }) =>
        block.type === "text" ? (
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
            aria-label={t("modules.templates.blocks.choose", { name: nameOf(block.type) })}
            className="block w-full cursor-pointer"
            onClick={choose}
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
        )
      }
    </BlockStage>
  );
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
