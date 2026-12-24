/** Words that style sheets print: on, off and required, in the person's language. */
export type DisplayWords = { on: string; off: string; required: string };

const quoted = (text: string) => `"${text.replace(/["\\\n]/g, "")}"`;

/** Custom properties of the page root that `themes.css` prints. */
export const wordStyle = (words: DisplayWords): Record<string, string> => ({
  "--switch-on": quoted(words.on),
  "--switch-off": quoted(words.off),
  "--mandatory-word": quoted(`(${words.required})`),
});
