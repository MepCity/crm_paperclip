import { mergeToken } from "@crm/core/mail/merge";
import type { useUiTranslations } from "@/i18n/client-provider";
import { type Block, type ColumnsBlock, type LeafBlock, newBlock, type TextBlock } from "./blocks";

export const GALLERY = {
  basic: [
    "blank",
    "singleColumn",
    "twoColumns",
    "twoColumnsImage1",
    "twoColumnsImage2",
    "threeColumns",
  ],
  celebration: ["congratulations"],
  invitation: ["eventInvitation"],
  followUp: ["meetingFollowUp"],
  productPromotion: ["newProduct"],
  notification: ["update"],
} as const;
export type GalleryCategory = keyof typeof GALLERY;
export type GalleryLayout = (typeof GALLERY)[GalleryCategory][number];

type Letter = Exclude<GalleryLayout, (typeof GALLERY)["basic"][number]>;
type GalleryText =
  | "header"
  | "heading"
  | "text"
  | "button"
  | "footer"
  | "greeting"
  | "regards"
  | `${Letter}.${"title" | "text"}`
  | `${"eventInvitation" | "meetingFollowUp" | "newProduct"}.button`;

const HEADER = "#1f3a5f";
const PALE = "#f3f5f8";

/** The blocks a gallery layout starts with; its texts are in the reader's language. */
export function layoutBlocks(
  layout: GalleryLayout,
  module: string,
  t: ReturnType<typeof useUiTranslations>,
): Block[] {
  const say = (key: GalleryText) => t(`modules.templates.gallery.${key}`);
  const text = (html: string, look: Partial<TextBlock> = {}): TextBlock => ({
    ...(newBlock("text", { text: "", button: "" }) as TextBlock),
    html,
    ...look,
  });
  const part = (type: "image" | "button" | "divider", label = ""): LeafBlock =>
    newBlock(type, { text: "", button: label }) as LeafBlock;
  const image = (width = 552): LeafBlock => ({ ...part("image"), width }) as LeafBlock;
  const columns = (...content: LeafBlock[][]): ColumnsBlock => ({
    ...(newBlock("columns", { text: "", button: "" }) as ColumnsBlock),
    columns: content,
  });
  const titled = () => text(`<h3>${say("heading")}</h3><p>${say("text")}</p>`);
  const header = (title: string) =>
    text(`<h2><span style="color: #ffffff">${title}</span></h2>`, {
      background: HEADER,
      align: "center",
      padding: "24px",
    });
  const footer = () =>
    text(`<p>${say("footer")}</p>`, { background: PALE, align: "center", padding: "12px 24px" });
  const person = module === "Leads" || module === "Contacts";
  const letter = (name: Letter) => [
    text(
      `<p>${say("greeting")}${person ? ` ${mergeToken(module, "First_Name")}` : ""},</p><p>${say(`${name}.text`)}</p>`,
    ),
  ];
  const regards = () => text(`<p>${say("regards")}<br>${mergeToken("Users", "Name")}</p>`);

  switch (layout) {
    case "blank":
      return [text("")];
    case "singleColumn":
      return [
        header(say("header")),
        image(),
        text(`<p>${say("text")}</p>`),
        part("button", say("button")),
        footer(),
      ];
    case "twoColumns":
      return [image(), text(`<p>${say("text")}</p>`), columns([titled()], [titled()]), footer()];
    case "twoColumnsImage1":
      return [
        image(),
        text(`<p>${say("text")}</p>`),
        columns([image(240)], [titled()]),
        columns([image(240)], [titled()]),
      ];
    case "twoColumnsImage2":
      return [image(), columns([image(240), titled()], [image(240), titled()])];
    case "threeColumns":
      return [
        image(),
        columns([image(144), titled()], [image(144), titled()], [image(144), titled()]),
        part("button", say("button")),
        text(`<p>${say("text")}</p>`),
      ];
    case "congratulations":
      return [header(say(`${layout}.title`)), image(), ...letter(layout), regards()];
    case "eventInvitation":
      return [
        header(say(`${layout}.title`)),
        ...letter(layout),
        part("button", say(`${layout}.button`)),
        part("divider"),
        regards(),
      ];
    case "meetingFollowUp":
      return [...letter(layout), part("button", say(`${layout}.button`)), regards()];
    case "newProduct":
      return [
        image(),
        header(say(`${layout}.title`)),
        ...letter(layout),
        columns([image(240), titled()], [image(240), titled()]),
        part("button", say(`${layout}.button`)),
        footer(),
      ];
    case "update":
      return [
        text(`<h2>${say(`${layout}.title`)}</h2>`, { background: PALE, padding: "24px" }),
        ...letter(layout),
        part("divider"),
        regards(),
      ];
  }
}
