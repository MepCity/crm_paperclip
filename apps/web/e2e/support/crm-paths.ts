export {
  moduleCreatePath,
  moduleDeduplicatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordClonePath,
  moduleRecordEditPath,
  moduleRecordMergePath,
  moduleRecordPath,
  moduleSubmissionsPath,
  moduleTagsPath,
} from "../../src/lib/crm-paths";

// Not from the module definition: it loads the message catalogs, which Playwright cannot import.
export const LEADS_MODULE = "Leads";
