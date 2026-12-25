import { expect, test } from "vitest";
import { accountsScreenDefinition } from "./accounts/definition";
import { contactsScreenDefinition } from "./contacts/definition";
import { formatModuleSearchSecondaryLine, formatNoteSearchExcerpt } from "./global-search-format";
import { leadsScreenDefinition } from "./leads/definition";

test("secondary line joins configured module fields", () => {
  expect(
    formatModuleSearchSecondaryLine(
      { id: "1", fields: { Email: "a@b.test", Phone: "555" } },
      leadsScreenDefinition,
    ),
  ).toBe("a@b.test · 555");
  expect(
    formatModuleSearchSecondaryLine(
      { id: "1", fields: { Phone: "555", Website: "https://example.com" } },
      accountsScreenDefinition,
    ),
  ).toBe("555 · https://example.com");
});

test("returns null when the module omits search config or values are empty", () => {
  expect(
    formatModuleSearchSecondaryLine(
      { id: "1", fields: { Email: "a@b.test" } },
      {
        ...contactsScreenDefinition,
        search: undefined,
      },
    ),
  ).toBeNull();
  expect(
    formatModuleSearchSecondaryLine({ id: "1", fields: {} }, contactsScreenDefinition),
  ).toBeNull();
});

test("note search excerpt returns single-line plain text via htmlToPlainText", () => {
  expect(
    formatNoteSearchExcerpt("<p>Meeting <b>summary</b></p><p>Follow up &amp; send quote.</p>"),
  ).toBe("Meeting summary Follow up & send quote.");
  expect(formatNoteSearchExcerpt("<p><br></p>")).toBeNull();
  expect(formatNoteSearchExcerpt(null)).toBeNull();
  const longText =
    "<p>This is a detailed follow-up note describing the full scope of the upcoming enterprise deployment and timeline milestones.</p>";
  const excerpt = formatNoteSearchExcerpt(longText, 50);
  expect(excerpt).toMatch(/…$/);
  expect((excerpt ?? "").length).toBeLessThanOrEqual(50);
});
