/** The font a person writes new e-mails in, chosen in the e-mail settings. */
export const MAIL_FONTS = [
  "Arial",
  "Courier New",
  "Georgia",
  "Tahoma",
  "Times New Roman",
  "Trebuchet MS",
  "Verdana",
] as const;
/** In points. */
export const MAIL_FONT_SIZES = [8, 10, 12, 14, 18, 24, 36] as const;

export type MailFont = {
  family: (typeof MAIL_FONTS)[number];
  size: (typeof MAIL_FONT_SIZES)[number];
};
export const DEFAULT_MAIL_FONT: MailFont = { family: "Verdana", size: 10 };

export const mailFontStyle = ({ family, size }: MailFont) => ({
  fontFamily: `${family}, sans-serif`,
  fontSize: `${size}pt`,
});

/** The text without the font `inMailFont` gave it. */
export const withoutMailFont = (html: string) =>
  /^<div style="font-family: [^"]*; font-size: \d+pt">([\s\S]*)<\/div>$/.exec(html)?.[1] ?? html;

/** The text of a message in its writer's font; parts with a font of their own keep it. */
export function inMailFont(html: string, font: MailFont): string {
  const { fontFamily, fontSize } = mailFontStyle(font);
  return html && `<div style="font-family: ${fontFamily}; font-size: ${fontSize}">${html}</div>`;
}
