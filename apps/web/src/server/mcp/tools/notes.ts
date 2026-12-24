import { ValidationError } from "@crm/core/errors";
import { isNoteParent, notesParentModules } from "@crm/core/records/delete-cascade";
import { z } from "zod";
import {
  NOTE_CONTENT_MAX,
  NOTE_TITLE_MAX,
  stripMarkup,
} from "@/components/records/notes/note-content-policy";
import { operationPermission } from "@/lib/api/route-permissions";
import { operations } from "@/lib/api/wire/operations";
import { defineTool, type ToolContext } from "../tool";
import { compactRecord, TEXT_LIMIT } from "../values";
import { moduleInput, readModule } from "./modules";
import { pageAnswer, pageInput, viewOf } from "./records";
import {
  assertAllowed,
  idInput,
  MAX_ROWS,
  ROWS_ANSWER,
  requestKeyInput,
  rowsAnswer,
  storedOnce,
  writeRows,
} from "./writing";

const NOTES = "Notes";

async function parentModule(tools: ToolContext, name: string): Promise<string> {
  const { apiName } = await readModule(tools, name);
  if (!isNoteParent(apiName))
    throw new ValidationError({
      module: [
        `Records of ${apiName} have no notes. These have: ${notesParentModules.join(", ")}.`,
      ],
    });
  return apiName;
}

/** Text a person reads, with its line breaks, from the markup a note is stored in. */
const plainText = (html: string): string =>
  stripMarkup(html.replace(/<br\s*\/?>|<\/(?:p|div|li|blockquote)>/gi, "$&\n"))
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();

const markup = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/\r\n|\r|\n/g, "<br>");

export const getNotes = defineTool({
  name: "getNotes",
  title: "List notes",
  description:
    "The notes of one record, newest first: title, text, who wrote it and when. A long text is shortened; getRecord with the module Notes gives it whole.",
  access: "read",
  input: z.strictObject({
    module: moduleInput,
    id: idInput.describe("Id of the record whose notes you want."),
    page: pageInput,
    per_page: z.literal([10, 20, 50]).default(20),
  }),
  module: () => NOTES,
  async run(tools, { module: name, id, page, per_page }) {
    const module = await parentModule(tools, name);
    const { method, path } = operations.record;
    await assertAllowed(tools, operationPermission(method, path), NOTES);
    // Whoever may not open the record does not learn whether it has notes.
    await tools.records.get(module, id);
    const notes = await tools.records.getModule(NOTES);
    const found = await tools.records.list(NOTES, {
      viewId: (await viewOf(tools, NOTES)).id,
      fields: [
        "Note_Title",
        "Note_Content",
        "Owner",
        "Created_By",
        "Created_Time",
        "Modified_Time",
      ],
      filters: { field: "Parent_Id", comparator: "equal", value: { module, id } },
      sort: { field: "Created_Time", order: "desc" },
      ...{ page, perPage: per_page },
    });
    return pageAnswer(
      page,
      found.moreRecords,
      await Promise.all(
        found.records.map((note) =>
          compactRecord(
            tools,
            notes,
            {
              ...note,
              fields: {
                ...note.fields,
                Note_Content: plainText(`${note.fields.Note_Content ?? ""}`),
              },
            },
            TEXT_LIMIT.list * 4,
          ),
        ),
      ),
    );
  },
});

export const createNotes = defineTool({
  name: "createNotes",
  title: "Add notes",
  description: `Adds notes to records of one module. The text is plain: line breaks are kept, and markup shows as typed.
${ROWS_ANSWER}`,
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: z.strictObject({
    module: moduleInput,
    notes: z
      .array(
        z.strictObject({
          record_id: idInput.describe("Id of the record the note is about."),
          title: z.string().max(NOTE_TITLE_MAX).optional(),
          content: z.string().trim().min(1).max(NOTE_CONTENT_MAX),
        }),
      )
      .min(1)
      .max(MAX_ROWS),
    request_key: requestKeyInput,
  }),
  module: () => NOTES,
  async run(tools, { module: name, notes, request_key }) {
    const module = await parentModule(tools, name);
    const metadata = await tools.records.getModule(NOTES);
    const { change, repeated } = storedOnce(tools, request_key);
    const results = await writeRows(
      tools,
      operations.create,
      metadata,
      notes.map(({ record_id, title, content }) => ({
        Parent_Id: { module, id: record_id },
        ...(title ? { Note_Title: title } : {}),
        Note_Content: markup(content),
      })),
      {
        change,
        done: ({ details }) => ({ status: repeated.has(details.id) ? "stored_before" : "created" }),
      },
    );
    return rowsAnswer(metadata, results);
  },
});
