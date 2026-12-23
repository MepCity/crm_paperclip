import type { BlueprintDefinition, BlueprintTransition, StoredBlueprint } from "./model";

/** The stock samples never change by themselves, so they carry the time they were written. */
const WRITTEN = "2026-01-01T00:00:00.000Z";

type Sketch = Pick<BlueprintTransition, "id" | "name" | "from" | "to" | "x" | "y"> &
  Partial<Pick<BlueprintTransition, "color" | "common" | "during">>;

const transition = ({ color = "blue", common = false, during = [], ...rest }: Sketch) => ({
  ...rest,
  color,
  common,
  during,
  description: "",
  fromAll: false,
  before: { owners: [{ kind: "record_owner" as const }], criteria: null },
  after: [],
});

function sample(
  id: string,
  head: Pick<StoredBlueprint, "name" | "module" | "field">,
  definition: BlueprintDefinition,
): StoredBlueprint {
  return {
    id,
    ...head,
    description: "",
    layoutId: `${head.module}:layout:default`,
    enabled: false,
    position: 1,
    draft: null,
    published: { ...definition, version: 1, publishedAt: WRITTEN },
    revision: 1,
    createdBy: "",
    createdAt: WRITTEN,
    updatedBy: "",
    updatedAt: WRITTEN,
  };
}

/** The two blueprints every organization starts with, both switched off. */
const SAMPLES: readonly StoredBlueprint[] = [
  sample(
    "sample-leads",
    { name: "Lead nurturing process", module: "Leads", field: "Lead_Status" },
    {
      criteria: null,
      continuous: false,
      states: [
        { value: "", x: 340, y: 20 },
        { value: "Not Contacted", x: 340, y: 180 },
        { value: "Attempted to Contact", x: 40, y: 260 },
        { value: "Contacted", x: 340, y: 340 },
        { value: "Lost Lead", x: 40, y: 500 },
        { value: "Pre-Qualified", x: 340, y: 500 },
        { value: "Junk Lead", x: 640, y: 500 },
      ],
      transitions: [
        transition({
          id: "gather-details",
          name: "Gather details",
          from: [""],
          to: "Not Contacted",
          x: 340,
          y: 100,
          during: [
            {
              kind: "message",
              id: "message",
              text: "Collect the contact details of the lead before the first call.",
            },
            { kind: "field", id: "email", field: "Email", required: true, validation: null },
            { kind: "field", id: "phone", field: "Phone", required: true, validation: null },
            { kind: "field", id: "city", field: "City", required: true, validation: null },
          ],
        }),
        transition({
          id: "no-answer",
          name: "No answer",
          from: ["Not Contacted"],
          to: "Attempted to Contact",
          color: "orange",
          x: 140,
          y: 180,
        }),
        transition({
          id: "re-attempt",
          name: "Re-attempt",
          from: ["Attempted to Contact"],
          to: "Not Contacted",
          x: 240,
          y: 240,
        }),
        transition({
          id: "establish-contact",
          name: "Establish contact",
          from: ["Not Contacted", "Attempted to Contact"],
          to: "Contacted",
          common: true,
          color: "green",
          x: 340,
          y: 290,
        }),
        transition({
          id: "not-interested",
          name: "Not interested",
          from: ["Contacted"],
          to: "Lost Lead",
          color: "red",
          x: 140,
          y: 420,
        }),
        transition({
          id: "start-engagement",
          name: "Start engagement",
          from: ["Contacted"],
          to: "Pre-Qualified",
          color: "green",
          x: 340,
          y: 420,
        }),
        transition({
          id: "bad-lead",
          name: "Bad lead",
          from: ["Contacted"],
          to: "Junk Lead",
          color: "red",
          x: 560,
          y: 420,
        }),
      ],
    },
  ),
  sample(
    "sample-tasks",
    { name: "Task Process Management", module: "Tasks", field: "Status" },
    {
      criteria: {
        rows: [{ field: "Priority", comparator: "equal", value: "Highest" }],
        pattern: "1",
      },
      continuous: false,
      states: [
        { value: "Not Started", x: 340, y: 20 },
        { value: "In Progress", x: 340, y: 200 },
        { value: "Waiting on someone else", x: 640, y: 200 },
        { value: "Deferred", x: 40, y: 200 },
        { value: "Completed", x: 340, y: 380 },
      ],
      transitions: [
        transition({
          id: "started",
          name: "Started",
          from: ["Not Started"],
          to: "In Progress",
          x: 340,
          y: 110,
        }),
        transition({
          id: "awaiting-input",
          name: "Awaiting input",
          from: ["In Progress"],
          to: "Waiting on someone else",
          color: "orange",
          x: 520,
          y: 160,
        }),
        transition({
          id: "resume",
          name: "Resume",
          from: ["Waiting on someone else", "Deferred"],
          to: "In Progress",
          common: true,
          x: 520,
          y: 270,
        }),
        transition({
          id: "do-later",
          name: "Do later",
          from: ["In Progress"],
          to: "Deferred",
          color: "gray",
          x: 200,
          y: 160,
        }),
        transition({
          id: "mark-as-complete",
          name: "Mark as complete",
          from: ["In Progress"],
          to: "Completed",
          color: "green",
          x: 340,
          y: 290,
        }),
      ],
    },
  ),
];

/** The stored blueprints with the samples nobody changed or deleted yet. */
export function withSamples(
  stored: Iterable<readonly [string, StoredBlueprint]> = [],
): Map<string, StoredBlueprint> {
  return new Map([...SAMPLES.map((item) => [item.id, item] as const), ...stored]);
}

export const isSample = (id: string) => SAMPLES.some((item) => item.id === id);
