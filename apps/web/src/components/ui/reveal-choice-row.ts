/** Reveal a row inside its list without scrolling any of the list's ancestors. */
export function revealChoiceRow(list: HTMLElement, row: Element) {
  const bounds = list.getBoundingClientRect();
  const item = row.getBoundingClientRect();
  if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
  else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
}
