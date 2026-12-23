import type { ModuleMetadata } from "@crm/core/records";
import { expect, test } from "vitest";
import { dealField, dealMetadata } from "@/modules/deals/test-metadata";
import { dealStart } from "./deal-start";

const option = (value: string) => ({ displayValue: value, storedValue: value });
const stage = dealField("Stage", {
  dataType: "picklist",
  picklist: ["New", "Talks", "Won"].map(option),
});
const none = { pipeline: null, stage: null };

test("a converted deal starts in the first stage of the default pipeline", () => {
  const deals: ModuleMetadata = {
    ...dealMetadata([
      stage,
      dealField("Pipeline", {
        dataType: "picklist",
        defaultValue: "Renewals",
        picklist: ["Standard", "Renewals"].map(option),
      }),
    ]),
    fieldDependencies: [
      {
        parent: "Pipeline",
        child: "Stage",
        values: { Standard: ["New", "Talks", "Won"], Renewals: ["Talks", "Won"] },
        ordered: true,
      },
    ],
  };
  expect(dealStart(deals, none).fields).toEqual({ Pipeline: "Renewals", Stage: "Talks" });
  expect(dealStart(deals, { pipeline: "Standard", stage: "Won" }).fields).toEqual({
    Pipeline: "Standard",
    Stage: "Won",
  });
  // A stage the pipeline does not have is not sent.
  expect(dealStart(deals, { pipeline: null, stage: "New" }).fields.Stage).toBe("Talks");
});

test("without pipelines only the stage is sent", () => {
  expect(dealStart(dealMetadata([stage]), none)).toMatchObject({
    pipelines: [],
    fields: { Stage: "New" },
  });
  expect(dealStart(undefined, none).stage).toBe("");
});
