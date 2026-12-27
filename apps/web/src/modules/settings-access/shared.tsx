"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { AccessApiError } from "./api";

export type Translate = (key: MessageKey, values?: MessageValues) => string;

const englishT: Translate = translator("en");

/** Server messages stay verbatim; the app's own fallbacks follow the interface language. */
export function errorText(error: unknown, t: Translate = englishT): string {
  if (error instanceof AccessApiError) {
    if (error.code === "permission_denied") return t("access.common.permissionDenied");
    return error.fullMessage;
  }
  return t("access.common.saveError");
}

const MODULE_FALLBACK_KEYS: Record<string, MessageKey> = {
  Products: "access.modules.Products",
  Quotes: "access.modules.Quotes",
  Invoices: "access.modules.Invoices",
};

/** Display name of a module API name in the interface language (metadata first). */
export function useModuleName(): (moduleApiName: string) => string {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  return (moduleApiName) => {
    const name = adapter.getModulePlural(moduleApiName);
    const fallback = MODULE_FALLBACK_KEYS[moduleApiName];
    return name === moduleApiName && fallback ? t(fallback) : name;
  };
}

export type Loaded<T> =
  | { status: "loading" }
  | { status: "error"; denied: boolean }
  | { status: "ready"; data: T };

/** Loads data (again on `reload`); the screens render loading, error and denied states. */
export function useLoad<T>(load: () => Promise<T>): [Loaded<T>, () => void] {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` re-runs the loader.
  useEffect(() => {
    let live = true;
    load()
      .then((data) => live && setState({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!live) return;
        const denied = error instanceof AccessApiError && error.code === "permission_denied";
        setState({ status: "error", denied });
      });
    return () => {
      live = false;
    };
  }, [load, tick]);
  return [state, useCallback(() => setTick((n) => n + 1), [])];
}

export function Screen<T>({
  state,
  title,
  actions,
  children,
}: {
  state: Loaded<T>;
  title: string;
  actions?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <section className="flex flex-col gap-4" data-settings-access>
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold text-text">{title}</h1>
        {state.status === "ready" ? actions : null}
      </header>
      {state.status === "loading" ? (
        <p role="status" className="text-sm text-text-muted">
          {t("access.common.loading")}
        </p>
      ) : state.status === "error" ? (
        <Alert variant="danger" title={state.denied ? t("access.common.accessDenied") : undefined}>
          {state.denied ? t("access.common.permissionDenied") : t("access.common.loadError")}
        </Alert>
      ) : (
        children(state.data)
      )}
    </section>
  );
}

export function HelpText({ children }: { children: ReactNode }) {
  return <p className="text-(length:--text-settings-body) text-text-muted">{children}</p>;
}

export const LEVEL_KEYS = {
  private: "access.dataSharing.levels.private",
  public_read: "access.dataSharing.levels.public_read",
  public_read_write: "access.dataSharing.levels.public_read_write",
  public_read_write_delete: "access.dataSharing.levels.public_read_write_delete",
} as const satisfies Record<string, MessageKey>;

export const SHARING_LEVEL_KEYS = {
  read: "access.dataSharing.sharingLevels.read",
  read_write: "access.dataSharing.sharingLevels.read_write",
  read_write_delete: "access.dataSharing.sharingLevels.read_write_delete",
} as const satisfies Record<string, MessageKey>;

export const SUBJECT_KIND_KEYS = {
  role: "access.kinds.role",
  role_and_subordinates: "access.kinds.roleAndSubordinates",
  group: "access.kinds.group",
} as const satisfies Record<string, MessageKey>;
