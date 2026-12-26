"use client";

import { createContext, useContext } from "react";

/** Record sections rendered on paper expand their tables and leave out interactive controls. */
export const PrintContent = createContext(false);
export const PrintTableTitle = createContext<string | undefined>(undefined);
export const usePrintContent = () => useContext(PrintContent);
