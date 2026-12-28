"use client";

import { useRouter } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { NotFoundMessage } from "@/components/shell/not-found-message";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useToolPermission } from "@/lib/access";
import { useListSettings, useModule, useView } from "@/lib/api/client/hooks";
import { isPhoneLayout } from "@/lib/preferences";
import { useViewPage, type ViewPageProps } from "../views/use-view-page";
import { SplitViewEditor } from "./split-view-editor";
import { SPLIT_PARAM, useSplitViews } from "./use-split-views";

/** Creates or changes a split view on a page of its own; the list opens with it afterwards. */
export function SplitViewPage({
  splitId,
  ...props
}: ViewPageProps & { linkField: string; splitId?: string }) {
  const { module } = props;
  const router = useRouter();
  const adapter = useMetadataDisplayAdapter();
  const mayManage = useToolPermission("manageViews");
  const metadata = useModule(module);
  const { views, loaded, error, remember, save } = useSplitViews(module);
  const { query, last, listHref } = useViewPage(props);
  const { change: changeSettings } = useListSettings(module, "");
  // A new split view starts from the columns of the list it was asked for in.
  const start = useView(module, splitId ? "" : (last?.id ?? ""));
  if (metadata.isError) throw metadata.error;
  if (query.isError) throw query.error;
  if (error) throw error;
  if (!metadata.data || !query.data || !loaded) return null;
  if (!splitId && last && !start.data && !start.isError) return null;
  const view = views.find(({ id }) => id === splitId);
  if (splitId && !view) return <NotFoundMessage />;
  if (!mayManage || (view && !view.editable)) return <AccessDenied />;
  return (
    <SplitViewEditor
      key={splitId ?? ""}
      module={module}
      fields={metadata.data.fields.map((field) => adapter.adaptField(module, field))}
      initialColumns={start.data?.columns ?? [props.linkField]}
      view={view}
      onCancel={() => router.push(listHref)}
      onSave={async (input, settle) => {
        const saved = await save(input, view);
        await settle();
        remember(saved.id);
        if (!isPhoneLayout()) changeSettings.ofModule({ presentation: "split" });
        const params = new URLSearchParams({ presentation: "split", [SPLIT_PARAM]: saved.id });
        router.push(`${listHref}?${params}`);
      }}
    />
  );
}
