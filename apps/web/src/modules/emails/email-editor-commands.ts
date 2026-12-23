import {
  applyNoteEditorCommand,
  restoreSelection,
} from "@/components/records/notes/note-editor-commands";

export type EmailEditorCommand =
  | "bold"
  | "italic"
  | "underline"
  | "strikeThrough"
  | "foreColor"
  | "hiliteColor"
  | "insertUnorderedList"
  | "insertOrderedList"
  | "justifyLeft"
  | "justifyCenter"
  | "justifyRight"
  | "fontName"
  | "fontSize"
  | "quote";

const STYLED = new Set(["justifyLeft", "justifyCenter", "justifyRight", "fontName", "fontSize"]);

/** The element around the caret with one of these names, inside the editor. */
export function enclosing(editor: HTMLElement, range: Range | null, names: string) {
  const node = range?.startContainer;
  const from = node instanceof Element ? node : node?.parentElement;
  const found = from?.closest<HTMLElement>(names);
  return found && found !== editor && editor.contains(found) ? found : null;
}

export function applyEmailEditorCommand(
  editor: HTMLElement,
  command: string,
  value: string | undefined,
  text: string | undefined,
  range: Range | null,
): void {
  if (!STYLED.has(command) && command !== "quote") {
    applyNoteEditorCommand(editor, command, value, text, range);
    return;
  }
  restoreSelection(editor, range);
  if (typeof document.execCommand !== "function") return;
  document.execCommand("styleWithCSS", false, "true");
  if (command !== "quote") document.execCommand(command, false, value);
  // Pressing it again takes the text out of the quote.
  else if (enclosing(editor, range, "blockquote")) document.execCommand("outdent");
  else document.execCommand("formatBlock", false, "blockquote");
}

export type TableChange = "rowBelow" | "columnRight" | "deleteRow" | "deleteColumn" | "deleteTable";

const CELL_STYLE = "border: 1px solid #cccccc; padding: 6px 8px; vertical-align: top";

export function tableHtml(rows: number, columns: number): string {
  const cell = `<td style="${CELL_STYLE}"><br></td>`;
  const row = `<tr>${cell.repeat(columns)}</tr>`;
  return `<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse: collapse; width: 100%"><tbody>${row.repeat(rows)}</tbody></table><div><br></div>`;
}

/** Changes the table around the caret; false when there is none. */
export function changeTable(
  editor: HTMLElement,
  range: Range | null,
  change: TableChange,
): boolean {
  const cell = enclosing(editor, range, "td, th") as HTMLTableCellElement | null;
  const row = cell?.closest("tr");
  const table = cell?.closest("table");
  if (!cell || !row || !table || !editor.contains(table)) return false;
  const like = (source: HTMLTableCellElement) => {
    const copy = source.cloneNode(false) as HTMLTableCellElement;
    copy.removeAttribute("colspan");
    copy.removeAttribute("rowspan");
    copy.innerHTML = "<br>";
    return copy;
  };
  const at = cell.cellIndex;
  if (change === "deleteTable") table.remove();
  else if (change === "rowBelow") {
    const added = row.cloneNode(false) as HTMLTableRowElement;
    added.append(...[...row.cells].map(like));
    row.after(added);
  } else if (change === "columnRight") {
    for (const each of table.rows) {
      const beside = each.cells[Math.min(at, each.cells.length - 1)];
      beside?.after(like(beside));
    }
  } else if (change === "deleteRow") {
    if (table.rows.length === 1) table.remove();
    else row.remove();
  } else {
    for (const each of [...table.rows]) each.cells[at]?.remove();
    if ([...table.rows].every((each) => each.cells.length === 0)) table.remove();
  }
  return true;
}
