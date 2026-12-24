"use client";

import type { Audience } from "@crm/core/incentives/model";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { english, type MessageKey, type MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

const AudienceContext = createContext<Audience>("users");
export const useAudience = () => useContext(AudienceContext);

/** Whom the screens below are about: people with incentives, or partners with commissions. */
export function AudienceProvider({
  audience,
  children,
}: {
  audience: Audience;
  children: ReactNode;
}) {
  return <AudienceContext.Provider value={audience}>{children}</AudienceContext.Provider>;
}

/** The texts of incentives that read otherwise when partners earn commissions. */
const forPartners = (key: string): MessageKey | null => {
  const [area, ...path] = key.split(".");
  if (area !== "incentives") return null;
  let text: unknown = english.partnerCommissions.words;
  for (const part of path)
    text = text && typeof text === "object" ? (text as Record<string, unknown>)[part] : undefined;
  return typeof text === "string"
    ? (`partnerCommissions.words.${path.join(".")}` as MessageKey)
    : null;
};

/** The translations of these screens, in the words of the audience. */
export function useWords() {
  const t = useUiTranslations();
  const audience = useAudience();
  return useMemo(
    () =>
      audience === "users"
        ? t
        : (key: MessageKey, values?: MessageValues) => t(forPartners(key) ?? key, values),
    [t, audience],
  );
}
