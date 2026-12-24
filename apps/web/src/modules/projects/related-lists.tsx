import { english } from "@/i18n/catalogs";
import type { RelatedListDefinition } from "../types";
import { PlanCardBody } from "./plan-card";
import { TimeCardBody } from "./time-card";

const lists = english.metadata.relatedLists;

export const planList = (order: number): RelatedListDefinition => ({
  id: "project-plan",
  title: lists.projectPlan,
  moduleKey: "P2",
  order,
  targetId: "related-list-project-plan",
  renderBody: ({ record, recordPath }) =>
    record ? (
      <PlanCardBody project={record} taskHref={(id) => recordPath("Tasks", id)} />
    ) : undefined,
});

export const timeList = (order: number): RelatedListDefinition => ({
  id: "time-records",
  title: lists.timeRecords,
  moduleKey: "P2",
  order,
  targetId: "related-list-time-records",
  renderBody: ({ record }) => (record ? <TimeCardBody project={record} /> : undefined),
});
