"use client";
import type { LayoutDefinition } from "@crm/core/customization";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { LayoutEditor } from "./layout-editor";
import { defaultLayoutRow, type LayoutEditorData, type LayoutRow } from "./layouts-model";
import { ModuleFrame } from "./module-frame";

export function LayoutsScreen({
  orgSlug,
  module,
  rows = [defaultLayoutRow()],
  editor,
  layouts,
  startEditing = false,
}: {
  orgSlug: string;
  module: string;
  rows?: LayoutRow[];
  editor?: LayoutEditorData;
  layouts?: readonly LayoutDefinition[];
  startEditing?: boolean;
}) {
  const copy = useSettingsLabel();
  const t = useUiTranslations();
  const [editing, setEditing] = useState(startEditing);
  const [selected, setSelected] = useState<string>();
  const [saved, setSaved] = useState<{ from?: string; data: LayoutEditorData }>();
  const current = saved && saved.from === editor?.revision ? saved.data : editor;
  const initialLayout = selected
    ? ((current?.layout.id === selected
        ? current.layout
        : layouts?.find(({ id }) => id === selected)) ?? current?.layout)
    : current?.layout;
  const choices = layouts?.map((layout) =>
    current?.layout.id === layout.id ? current.layout : layout,
  );

  if (editing && current && initialLayout) {
    return (
      <LayoutEditor
        orgSlug={orgSlug}
        module={module}
        initialLayout={initialLayout}
        layouts={choices}
        fields={current.fields}
        closed={current.closed}
        health={current.health}
        retired={current.retired}
        sets={current.sets}
        related={current.related}
        users={current.users}
        initialRevision={current.revision}
        onCancel={() => setEditing(false)}
        onSaved={(layout, revision, fields, retired) =>
          setSaved({
            from: editor?.revision,
            data: { ...current, layout, revision, fields, retired },
          })
        }
      />
    );
  }

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="layouts" help="Layouts help">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-text-muted">
          {copy(
            "Design your own layouts to fit your business processes, then assign them to your user accounts based on permission profiles.",
          )}
        </p>
        {module === "Deals" && (
          <Link
            href={`/crm/${orgSlug}/settings/pipelines?mapping=1`}
            className="ml-auto text-sm text-primary hover:underline"
          >
            {t("settings.pipelines.mapping")}
          </Link>
        )}
        {editor ? (
          <button
            type="button"
            onClick={() => {
              setSelected(undefined);
              setEditing(true);
            }}
            className="shrink-0 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-text hover:bg-primary/90"
          >
            {copy("Customize Layout")}
          </button>
        ) : (
          <button
            type="button"
            disabled
            title={t("settings.notAvailable")}
            className="shrink-0 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-text opacity-60 cursor-not-allowed"
          >
            {copy("Create New Layout")}
          </button>
        )}
      </div>
      <div className="max-h-[640px] overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-border bg-surface">
            <tr>
              {["Name", "Shared To", "Last Modified", "Status"].map((h) => (
                <th key={h} scope="col" className="px-4 py-3 font-semibold text-text">
                  {copy(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border last:border-0">
                <td className="px-4 py-4">
                  <span className="flex items-center gap-2">
                    {editor ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(row.id);
                          setEditing(true);
                        }}
                        aria-label={t("settings.layoutEditor.editNamed", {
                          name: row.name === "Standard" ? copy(row.name) : row.name,
                        })}
                        className="font-semibold text-primary hover:underline text-left cursor-pointer"
                      >
                        {row.name === "Standard" ? copy(row.name) : row.name}
                      </button>
                    ) : (
                      <span className="font-semibold text-primary">
                        {row.name === "Standard" ? copy(row.name) : row.name}
                      </span>
                    )}
                    {module === "Leads" ? (
                      <button
                        type="button"
                        aria-label={copy("More")}
                        disabled
                        title={t("settings.notAvailable")}
                        className="text-text-muted opacity-60 cursor-not-allowed"
                      >
                        <MoreHorizontal className="size-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                </td>
                <td className="px-4 py-4 text-text-muted">{copy(row.sharedTo)}</td>
                <td className="px-4 py-4 text-text-muted">{row.lastModifiedAt ?? ""}</td>
                <td className="px-4 py-4">
                  <button
                    type="button"
                    role="switch"
                    data-switch-track
                    data-selected={row.status || undefined}
                    aria-checked={row.status}
                    aria-label={t("settings.layoutStatus", {
                      name: row.name === "Standard" ? copy(row.name) : row.name,
                    })}
                    disabled
                    title={t("settings.notAvailable")}
                    className={`relative inline-flex h-5 w-9 rounded-full opacity-60 cursor-not-allowed ${row.status ? "bg-success" : "bg-border"}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`absolute top-0.5 size-4 rounded-full bg-surface ${row.status ? "right-0.5" : "left-0.5"}`}
                    />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ModuleFrame>
  );
}
