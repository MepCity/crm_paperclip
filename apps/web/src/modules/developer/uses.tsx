"use client";

import type { NamedBy } from "@crm/core/variables/model";
import { useEffect, useState } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Result } from "@/modules/functions/result";

/** What names an item in its text; shown before it is renamed or deleted. */
export function Uses({
  orgSlug,
  load,
}: {
  orgSlug: string;
  load: () => Promise<Result<NamedBy[]>>;
}) {
  const t = useUiTranslations();
  const [uses, setUses] = useState<readonly NamedBy[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the dialog opens
  useEffect(() => {
    let live = true;
    load().then(
      (result) => live && result.ok && setUses(result.value),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  if (!uses.length) return null;
  return (
    <div className="space-y-1 text-sm text-text">
      <p>{t("developer.common.usedIn")}</p>
      <ul className="list-disc pl-5">
        {uses.map(({ kind, id, name }) => (
          <li key={id}>
            <Link
              href={
                kind === "function"
                  ? `/crm/${orgSlug}/settings/functions/${id}`
                  : `/crm/${orgSlug}/settings/templates?type=email`
              }
            >
              {t(`developer.common.usedKind.${kind}`, { name })}
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-text-muted">{t("developer.common.usedWarning")}</p>
    </div>
  );
}
