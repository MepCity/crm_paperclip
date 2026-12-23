export const HOME_TABS = ["detail", "list", "rules", "home", "form", "print", "templates"] as const;
export type HomeTab = (typeof HOME_TABS)[number];

export const homeTab = (value: unknown): HomeTab =>
  HOME_TABS.find((tab) => tab === value) ?? "detail";
