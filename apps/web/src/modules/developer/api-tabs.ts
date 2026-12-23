export const apiTabs = ["usage", "limits", "names", "calls", "sdks"] as const;
export type ApiTab = (typeof apiTabs)[number];
