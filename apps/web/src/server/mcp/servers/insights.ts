import type { ServerTools } from "../tool";
import { getFields, getModules } from "../tools/modules";
import { executeCOQLQuery } from "../tools/query";
import {
  getCustomViews,
  getRecord,
  getRecordCount,
  getRecords,
  searchRecords,
} from "../tools/records";
import { getRelatedRecords, getRelatedRecordsCount } from "../tools/related";

export const insights: ServerTools = {
  about: "It reads records and counts them. It changes nothing.",
  tools: [
    getModules,
    getFields,
    executeCOQLQuery,
    getRecords,
    getRecord,
    searchRecords,
    getRecordCount,
    getRelatedRecordsCount,
    getRelatedRecords,
    getCustomViews,
  ],
};
