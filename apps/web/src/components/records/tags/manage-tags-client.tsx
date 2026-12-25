"use client";

import { useCallback, useEffect, useState } from "react";
import {
  countTagRecordsAction,
  mutateTagCatalogueAction,
  readTagCatalogueAction,
  type TagCatalogueResult,
} from "@/app/crm/[orgSlug]/tags/actions";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useStableTranslations } from "@/lib/records/use-stable-translations";
import { ManageTagsPage } from "./manage-tags-page";

function errorMessageOf(result: Extract<TagCatalogueResult, { status: "error" }>): string {
  return (
    Object.values(result.fieldErrors ?? {})
      .flat()
      .join(" ") || result.message
  );
}

export function ManageTagsClient({
  orgSlug,
  module,
  moduleName,
  onBack,
}: {
  orgSlug: string;
  module: string;
  moduleName: string;
  onBack: () => void;
}) {
  const [result, setResult] = useState<Extract<TagCatalogueResult, { status: "success" }> | null>(
    null,
  );
  const t = useStableTranslations();
  const display = useMetadataDisplayAdapter();
  const [loadError, setLoadError] = useState<string | null>(null);

  const applyMutation = useCallback((next: TagCatalogueResult): string | null => {
    if (next.status === "error") return errorMessageOf(next);
    setResult(next);
    setLoadError(null);
    return null;
  }, []);

  useEffect(() => {
    let active = true;
    setResult(null);
    setLoadError(null);
    readTagCatalogueAction(orgSlug, module)
      .then((next) => {
        if (!active) return;
        if (next.status === "error") setLoadError(errorMessageOf(next));
        else setResult(next);
      })
      .catch(() => {
        if (active) setLoadError(t("recordUi.tags.loadFailed"));
      });
    return () => {
      active = false;
    };
  }, [orgSlug, module, t]);

  return (
    <ManageTagsPage
      moduleName={display.getModulePlural(module, moduleName)}
      onBack={onBack}
      tags={result?.tags}
      tagsCapacity={result?.capacity ?? 100}
      loading={!result && !loadError}
      error={loadError}
      canManage={result?.canManage ?? false}
      onCreateTags={async (names) =>
        applyMutation(
          await mutateTagCatalogueAction(orgSlug, module, { kind: "createMany", names }),
        )
      }
      onRenameTag={async (id, name) =>
        applyMutation(await mutateTagCatalogueAction(orgSlug, module, { kind: "rename", id, name }))
      }
      onRecolorTag={async (id, color) =>
        applyMutation(
          await mutateTagCatalogueAction(orgSlug, module, { kind: "recolor", id, color }),
        )
      }
      onDeleteTag={async (id) =>
        applyMutation(await mutateTagCatalogueAction(orgSlug, module, { kind: "delete", id }))
      }
      onCountTag={async (id) => {
        const answer = await countTagRecordsAction(orgSlug, module, id);
        return answer.status === "success" ? answer.count : null;
      }}
    />
  );
}
