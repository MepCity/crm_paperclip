import type { ServerTools } from "../tool";
import { createFields, getFieldsWithID, updateField } from "../tools/fields";
import {
  createGlobalPicklist,
  getBulkGlobalPicklists,
  getSingleGlobalPicklists,
  updateGlobalPicklistById,
} from "../tools/global-picklists";
import { getLayoutById, getLayouts, getModuleByApiName, updateLayout } from "../tools/layouts";
import { createModules, updateModules } from "../tools/module-writes";
import { getFields, getModules } from "../tools/modules";
import { getProfiles } from "../tools/organization";

import { getCustomViews } from "../tools/records";
import { viewTools } from "../tools/views";

export const customization: ServerTools = {
  about:
    "It reads and changes how modules are set up: modules, fields, pick lists, form layouts and saved views. It touches no record. A change holds for everybody in the organization at once, so look at the present state first and do only what the person asked for. No tool deletes a field or a module.",
  tools: [
    getModules,
    getModuleByApiName,
    getProfiles,
    createModules,
    updateModules,
    getFields,
    getFieldsWithID,
    createFields,
    updateField,
    getLayouts,
    getLayoutById,
    updateLayout,
    getCustomViews,
    ...viewTools,
    getBulkGlobalPicklists,
    getSingleGlobalPicklists,
    createGlobalPicklist,
    updateGlobalPicklistById,
  ],
};
