import type { McpTool } from "./tool";
import { convertLead, getLeadConversionOptions } from "./tools/convert-lead";
import { createFields, getFieldsWithID, updateField } from "./tools/fields";
import {
  createGlobalPicklist,
  getBulkGlobalPicklists,
  getSingleGlobalPicklists,
  updateGlobalPicklistById,
} from "./tools/global-picklists";
import { getLayoutById, getLayouts, getModuleByApiName, updateLayout } from "./tools/layouts";
import { getFields, getModules } from "./tools/modules";
import { createNotes, getNotes } from "./tools/notes";
import { getOrganization, getUsers } from "./tools/organization";
import { executeCOQLQuery } from "./tools/query";
import {
  getCustomViews,
  getRecord,
  getRecordCount,
  getRecords,
  searchRecords,
} from "./tools/records";
import { getRecycleBinRecords, restoreRecycleBinRecords } from "./tools/recycle-bin";
import { getRelatedRecords, getRelatedRecordsCount } from "./tools/related";
import { getDataSharing, getSharingRules } from "./tools/sharing";
import { postAddTags, postRemoveTags } from "./tools/tags";
import {
  createFieldUpdates,
  createWebhooks,
  createWorkflowTasks,
  getEmailNotifications,
  getFieldUpdates,
  getWebhooks,
  getWorkflowTasks,
  postEmailNotifications,
  updateEmailNotification,
  updateFieldUpdateById,
} from "./tools/workflow-actions";
import {
  deleteWorkflowRuleById,
  getWorkflowConfigurations,
  getWorkflowRuleById,
  getWorkflowRules,
  getWorkflowRuleUsage,
  postWorkflowRule,
  reorderWorkflowRules,
  updateWorkflowRuleById,
} from "./tools/workflow-rules";
import { createRecords, deleteRecords, updateRecords, upsertRecords } from "./tools/write-records";

export const TOOL_GROUPS: readonly { key: string; tools: readonly McpTool[] }[] = [
  {
    key: "records",
    tools: [
      executeCOQLQuery,
      getRecords,
      getRecord,
      searchRecords,
      getRecordCount,
      getRelatedRecordsCount,
      getRelatedRecords,
      createRecords,
      updateRecords,
      upsertRecords,
      deleteRecords,
      getLeadConversionOptions,
      convertLead,
      getRecycleBinRecords,
      restoreRecycleBinRecords,
    ],
  },
  { key: "notesTags", tools: [getNotes, createNotes, postAddTags, postRemoveTags] },
  { key: "modules", tools: [getModules, getModuleByApiName] },
  {
    key: "fields",
    tools: [
      getFields,
      getFieldsWithID,
      createFields,
      updateField,
      getBulkGlobalPicklists,
      getSingleGlobalPicklists,
      createGlobalPicklist,
      updateGlobalPicklistById,
    ],
  },
  { key: "layouts", tools: [getLayouts, getLayoutById, updateLayout] },
  { key: "views", tools: [getCustomViews] },
  { key: "rules", tools: [getDataSharing, getSharingRules] },
  { key: "functions", tools: [] },
  { key: "buttonsLinks", tools: [] },
  { key: "widgets", tools: [] },
  { key: "webTabs", tools: [] },
  { key: "homePages", tools: [] },
  { key: "clientScripts", tools: [] },
  { key: "kiosks", tools: [] },
  { key: "wizards", tools: [] },
  { key: "components", tools: [] },
  {
    key: "workflow",
    tools: [
      getWorkflowConfigurations,
      getWorkflowRules,
      getWorkflowRuleById,
      postWorkflowRule,
      updateWorkflowRuleById,
      reorderWorkflowRules,
      deleteWorkflowRuleById,
      getWorkflowRuleUsage,
      getFieldUpdates,
      createFieldUpdates,
      updateFieldUpdateById,
      getEmailNotifications,
      postEmailNotifications,
      updateEmailNotification,
      getWorkflowTasks,
      createWorkflowTasks,
      getWebhooks,
      createWebhooks,
    ],
  },
  { key: "organization", tools: [getOrganization, getUsers] },
];
