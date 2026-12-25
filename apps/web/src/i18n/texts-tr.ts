import { giveTexts } from "#catalog-source";
import { turkish } from "./turkish";

giveTexts("tr", turkish);

/** Shows nothing: a page that renders it brings the Turkish texts to the browser. */
export function TurkishTexts() {
  return null;
}
