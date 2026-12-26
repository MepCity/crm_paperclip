import dynamic from "next/dynamic";

/** Only a page printed with a design loads what draws designs. */
export const DesignedPrint = dynamic(() =>
  import("./designed-print").then((module) => module.DesignedPrint),
);
export const DesignedListPrint = dynamic(() =>
  import("./designed-print").then((module) => module.DesignedListPrint),
);
