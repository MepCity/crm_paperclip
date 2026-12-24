"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import { createContext, useContext } from "react";
import { RELATED_TO_PARENTS } from "@/lib/records/parent-activities";

/** Lets Phone Call controls on a record detail open the Call create form for that record. */
const RecordCallContext = createContext<(() => void) | null>(null);
export const RecordCallProvider = RecordCallContext.Provider;
export const useRecordCall = () => useContext(RecordCallContext);

/** Whether the detail of a module can create linked activities (Add New, Phone Call controls). */
export const createsActivities = (module: string): boolean =>
  module === "Leads" ||
  module === "Contacts" ||
  Object.hasOwn(RELATED_TO_PARENTS, module) ||
  isMadeModule(module);
