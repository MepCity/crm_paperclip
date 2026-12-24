import type { ServerTools } from "../tool";
import { createFields, getFieldsWithID, updateField } from "../tools/fields";
import {
  createGlobalPicklist,
  getBulkGlobalPicklists,
  getSingleGlobalPicklists,
  updateGlobalPicklistById,
} from "../tools/global-picklists";
import { getLayoutById, getLayouts, getModuleByApiName, updateLayout } from "../tools/layouts";
import { getFields, getModules } from "../tools/modules";

export const customization: ServerTools = {
  about:
    "It reads and changes how modules are set up: fields, pick lists, global picklists and the layout of the form. It touches no record. A change holds for everybody in the organization at once, so look at the present state first and do only what the person asked for. No tool deletes a field or a module.",
  tools: [
    getModules,
    getModuleByApiName,
    getFields,
    getFieldsWithID,
    createFields,
    updateField,
    getLayouts,
    getLayoutById,
    updateLayout,
    getBulkGlobalPicklists,
    getSingleGlobalPicklists,
    createGlobalPicklist,
    updateGlobalPicklistById,
  ],
};
