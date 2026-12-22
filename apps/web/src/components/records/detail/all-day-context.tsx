"use client";

import type { FieldDefinition } from "@crm/core/records";
import { createContext, useContext } from "react";

const AllDayContext = createContext(false);

/** Set to true around the fields of an all-day event: From and To then show and edit a day only. */
export const AllDayProvider = AllDayContext.Provider;

export function useDayOnly(field: FieldDefinition): boolean {
  const allDay = useContext(AllDayContext);
  return allDay && (field.apiName === "Start_DateTime" || field.apiName === "End_DateTime");
}
