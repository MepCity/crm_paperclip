/** `limits` and `calls` have no tab; their addresses still open. */
export const apiTabs = ["usage", "credits", "names", "sdks", "limits", "calls"] as const;
export type ApiTab = (typeof apiTabs)[number];
