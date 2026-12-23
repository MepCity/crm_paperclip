import type { ReactNode } from "react";
import { OriginalNames } from "@/i18n/client-provider";

/** These screens change the names themselves, so a translation must not be saved as the name. */
export default function ModuleSettingsLayout({ children }: { children: ReactNode }) {
  return <OriginalNames>{children}</OriginalNames>;
}
