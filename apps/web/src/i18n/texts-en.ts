import { giveTexts } from "#catalog-source";
import { english } from "./english";

giveTexts("en", english);

/** Shows nothing: a page that renders it brings the English texts to the browser. */
export function EnglishTexts() {
  return null;
}
