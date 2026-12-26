import { errorText, ValidationError } from "../../../errors";
import type { FieldValue } from "../../contract";
import { CURRENCY_FIELD } from "../../currencies";
import { HISTORY_HOURS } from "../../picklist-history";
import { PIPELINE_FIELD } from "../../pipelines";
import type { FixtureModuleHooks } from "../hooks";
import {
  historyHours,
  latestOpenHistory,
  picklistHistoryRows,
  STAGE_HISTORY_DAYS,
} from "../picklist-history";
import { calendarDays, historyRow } from "./history";
import { applyDealRules, withSalesDurations } from "./rules";

export const dealsHooks: FixtureModuleHooks = {
  applyRules: applyDealRules,
  readFields: ["Sales_Cycle_Duration", "Overall_Sales_Duration"],
  readRecord: withSalesDurations,
  afterSeed(ctx) {
    const histories = ctx.moduleStore("DealHistory");
    let seedIndex = 0;
    for (const deal of ctx.moduleStore("Deals").records.values()) {
      if (seedIndex++ % 10 === 0 && deal.fields.Stage !== "Qualification") {
        const stamp = new Date(
          Date.parse(String(deal.fields.Created_Time)) - 2 * 86_400_000,
        ).toISOString();
        const fields = { ...deal.fields, Stage: "Qualification", Modified_Time: stamp };
        applyDealRules(fields, {});
        const first = historyRow({ id: deal.id, fields }, String(histories.nextId++));
        first.fields = {
          ...first.fields,
          Moved_To__s: deal.fields.Stage ?? null,
          Stage_Duration_Calendar_Days: 2,
        };
        histories.records.set(first.id, first);
        deal.fields = { ...deal.fields, Created_Time: stamp };
      }
      const row = historyRow(deal, String(histories.nextId++));
      histories.records.set(row.id, row);
    }
  },
  afterWrite(record, previous, ctx) {
    if (previous?.fields.Stage === record.fields.Stage) return;
    const history = (ctx.replacingStore ?? ctx.moduleStore)("DealHistory");
    const prior = latestOpenHistory(
      picklistHistoryRows(history, "Potential_Name", "Deals", record.id),
      STAGE_HISTORY_DAYS,
    );
    if (prior)
      history.records.set(prior.id, {
        ...prior,
        fields: {
          ...prior.fields,
          Moved_To__s: record.fields.Stage ?? null,
          [STAGE_HISTORY_DAYS]: calendarDays(
            String(prior.fields.Modified_Time),
            String(record.fields.Modified_Time),
            ctx.orgTimeZone,
          ),
          ...(Object.hasOwn(prior.fields, HISTORY_HOURS)
            ? { [HISTORY_HOURS]: historyHours(prior, record) }
            : {}),
        },
      });
    const row = historyRow(record, String(history.nextId++));
    history.records.set(row.id, row);
  },
  // A closed deal is done: its result would be lost in another one.
  mergeRefusal(deal, ctx) {
    const stage = ctx
      .fieldOptions?.("Deals", "Stage")
      ?.find((option) => option.storedValue === deal.fields.Stage)?.stage;
    return stage && stage.category !== "Open"
      ? new ValidationError({
          duplicateIds: [errorText("mergeClosedDeal", "Only open deals can be merged.")],
        })
      : null;
  },
  mergeFixedFields: ["Stage", "Closing_Date", "Probability", "Expected_Revenue", CURRENCY_FIELD],
  // A stage belongs to its pipeline and an amount to its currency, so they come along; the
  // probability stays the master's.
  mergeValues(master, source): Record<string, FieldValue> {
    const process = source(PIPELINE_FIELD);
    const money = source("Amount");
    return {
      ...(process &&
      process[PIPELINE_FIELD] !== master[PIPELINE_FIELD] &&
      process.Stage !== master.Stage
        ? { Stage: process.Stage ?? null, Probability: master.Probability ?? null }
        : {}),
      ...(money && money[CURRENCY_FIELD] !== master[CURRENCY_FIELD]
        ? { [CURRENCY_FIELD]: money[CURRENCY_FIELD] ?? null }
        : {}),
    };
  },
  mergeRelatedRecords: [{ module: "DealHistory", field: "Potential_Name" }],
};

export const historyHooks: FixtureModuleHooks = {
  orderRows: (rows) => {
    rows.reverse();
  },
};
