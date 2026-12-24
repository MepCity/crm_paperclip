import type { FieldKind } from "@/modules/settings-modules/field-draft";

export interface TemplateField {
  /** Its name and options are messages below `teamModules.templates.<id>`. */
  key: string;
  kind: FieldKind;
  required?: true;
}
/** What a team module can start as. Everything in it can be changed before the module is made. */
export const TEAM_TEMPLATES = {
  scratch: [],
  leave: [
    { key: "kind", kind: "picklist", required: true },
    { key: "start", kind: "date", required: true },
    { key: "end", kind: "date", required: true },
    { key: "days", kind: "double" },
    { key: "status", kind: "picklist" },
    { key: "reason", kind: "textarea" },
  ],
  purchase: [
    { key: "item", kind: "text", required: true },
    { key: "quantity", kind: "integer" },
    { key: "cost", kind: "currency" },
    { key: "needed", kind: "date" },
    { key: "priority", kind: "picklist" },
    { key: "status", kind: "picklist" },
    { key: "reason", kind: "textarea" },
  ],
  support: [
    { key: "category", kind: "picklist" },
    { key: "priority", kind: "picklist" },
    { key: "status", kind: "picklist" },
    { key: "due", kind: "date" },
    { key: "description", kind: "textarea" },
  ],
  event: [
    { key: "kind", kind: "picklist" },
    { key: "start", kind: "datetime" },
    { key: "end", kind: "datetime" },
    { key: "place", kind: "text" },
    { key: "budget", kind: "currency" },
    { key: "guests", kind: "integer" },
    { key: "status", kind: "picklist" },
    { key: "notes", kind: "textarea" },
  ],
  content: [
    { key: "channel", kind: "picklist" },
    { key: "publish", kind: "date" },
    { key: "status", kind: "picklist" },
    { key: "link", kind: "website" },
    { key: "brief", kind: "textarea" },
  ],
  candidate: [
    { key: "position", kind: "text" },
    { key: "phone", kind: "phone" },
    { key: "source", kind: "picklist" },
    { key: "interview", kind: "datetime" },
    { key: "stage", kind: "picklist" },
    { key: "notes", kind: "textarea" },
  ],
} as const satisfies Record<string, readonly TemplateField[]>;
export type TeamTemplate = keyof typeof TEAM_TEMPLATES;

/** Kinds a module can be made with; the others need the module itself, another one or a formula. */
export const STARTING_KINDS = [
  ...["text", "textarea", "email", "phone", "website", "integer", "double", "currency"],
  ...["percent", "date", "datetime", "boolean", "picklist", "multiselectpicklist"],
  ...["ownerlookup", "autonumber", "imageupload", "fileupload"],
] as FieldKind[];
export const WITH_OPTIONS: ReadonlySet<FieldKind> = new Set(["picklist", "multiselectpicklist"]);
