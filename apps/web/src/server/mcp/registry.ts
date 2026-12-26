import type { McpTool } from "./tool";
import { buttonLinkTools } from "./tools/buttons-links";
import { clientScriptTools, widgetTools } from "./tools/client-code";
import { componentTools } from "./tools/components";
import { convertLead, getLeadConversionOptions } from "./tools/convert-lead";
import { createFields, getFieldsWithID, updateField } from "./tools/fields";
import { kioskTools, wizardTools } from "./tools/flows";
import { functionTools } from "./tools/functions";
import {
  createGlobalPicklist,
  getBulkGlobalPicklists,
  getSingleGlobalPicklists,
  updateGlobalPicklistById,
} from "./tools/global-picklists";
import { layoutRuleTools } from "./tools/layout-rules";
import { getLayoutById, getLayouts, getModuleByApiName, updateLayout } from "./tools/layouts";
import { createModules, updateModules } from "./tools/module-writes";
import { getFields, getModules } from "./tools/modules";
import { createNotes, getNotes } from "./tools/notes";
import { getOrganization, getProfiles, getRoles, getUsers } from "./tools/organization";
import { homePageTools, webTabTools } from "./tools/pages";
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
import { viewTools } from "./tools/views";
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
  { key: "modules", tools: [getModules, getModuleByApiName, createModules, updateModules] },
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
  { key: "views", tools: [getCustomViews, ...viewTools] },
  { key: "rules", tools: layoutRuleTools },
  { key: "functions", tools: functionTools },
  { key: "buttonsLinks", tools: buttonLinkTools },
  { key: "widgets", tools: widgetTools },
  { key: "webTabs", tools: webTabTools },
  { key: "homePages", tools: homePageTools },
  { key: "clientScripts", tools: clientScriptTools },
  { key: "kiosks", tools: kioskTools },
  { key: "wizards", tools: wizardTools },
  { key: "components", tools: componentTools },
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
  {
    key: "organization",
    tools: [getUsers, getProfiles, getRoles, getOrganization, getDataSharing, getSharingRules],
  },
];
