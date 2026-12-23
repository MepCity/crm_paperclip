"use client";

import dynamic from "next/dynamic";

/** Loaded when somebody opens it: lists of most organizations never do. */
export const MassBasisDialog = dynamic(() =>
  import("./dialogs").then((module) => module.BasisDialog),
);
