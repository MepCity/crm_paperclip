import type { ModuleMetadata } from "@crm/core/records";
import { expect, test } from "vitest";
import type { RelatedListDefinition } from "@/modules/types";
import { metadataRelatedLists } from "./metadata-related-lists";
import { applyRelatedListLayout, type RelatedListLayout } from "./related-list-layout";

const list = (id: string): RelatedListDefinition => ({
  id,
  title: id,
  moduleKey: "P2",
  order: 0,
  targetId: `related-list-${id}`,
  emptyStateText: "",
});
const metadata = {
  fields: [],
  picklistHistoryLists: [
    { module: "Region_History", label: "Region History", parentField: "Parent" },
    { module: "Size_History", label: "Size History", parentField: "Parent" },
  ],
  linkedLists: [{ module: "Products", field: "Groups", label: "Groups" }],
} as unknown as ModuleMetadata;
const ids = (lists: readonly { id: string }[]) => lists.map(({ id }) => id);

test("puts picklist history right after the notes and linked lists at the end", () => {
  expect(
    ids(metadataRelatedLists("Quotes", [list("notes"), list("emails")], metadata)).slice(0, 4),
  ).toEqual(["notes", "Region_History", "Size_History", "emails"]);
  expect(ids(metadataRelatedLists("Quotes", [list("emails")], metadata)).slice(0, 3)).toEqual([
    "Region_History",
    "Size_History",
    "emails",
  ]);
});

test("a saved order still decides", () => {
  const layout: RelatedListLayout = {
    order: ["emails", "notes", "Region_History", "Size_History"],
    hidden: [],
  };
  const lists = metadataRelatedLists("Quotes", [list("notes"), list("emails")], metadata);
  expect(
    ids(applyRelatedListLayout(lists, layout)).filter((id) => layout.order.includes(id)),
  ).toEqual(layout.order);
});
