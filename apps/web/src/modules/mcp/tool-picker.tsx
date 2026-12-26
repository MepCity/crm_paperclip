"use client";

import { MAX_MCP_TOOLS } from "@crm/core/mcp/catalogue";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { matchesTool, type ToolGroup, toolDescription } from "./model";
import { loadMcpToolPicker } from "./settings-actions";

export function ToolPicker({
  orgSlug,
  value,
  onChange,
}: {
  orgSlug: string;
  value: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const t = useUiTranslations();
  const [groups, setGroups] = useState<readonly ToolGroup[]>();
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let current = true;
    loadMcpToolPicker(orgSlug)
      .then((answer) => {
        if (!current) return;
        if ("groups" in answer) setGroups(answer.groups);
        else setProblem(answer.status === "error" ? answer.message : t("common.error"));
      })
      .catch(() => {
        if (current) setProblem(t("common.error"));
      });
    return () => {
      current = false;
    };
  }, [orgSlug, t]);

  if (problem) return <Alert variant="danger">{problem}</Alert>;
  if (!groups) return <p role="status">{t("common.loading")}</p>;
  return <ToolChoices groups={groups} value={value} onChange={onChange} />;
}

export function ToolChoices({
  groups,
  value,
  onChange,
}: {
  groups: readonly ToolGroup[];
  value: readonly string[];
  onChange: (next: string[]) => void;
}) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(false);
  const selected = new Set(value);
  const visible = groups
    .map(({ key, tools }) => ({
      key,
      tools: tools.filter(({ name, title }) =>
        matchesTool(name, `${title} ${toolDescription(name, t)}`, query),
      ),
    }))
    .filter(({ tools }) => tools.length > 0);

  const toggle = (names: string[], checked: boolean) => {
    const next = new Set(selected);
    for (const name of names) {
      if (checked) next.add(name);
      else next.delete(name);
    }
    if (next.size > MAX_MCP_TOOLS) {
      setLimit(true);
      return;
    }
    setLimit(false);
    onChange([...next]);
  };

  return (
    <div className="flex flex-col gap-2">
      <TextField
        label={t("mcp.settings.searchTools")}
        type="search"
        value={query}
        onChange={setQuery}
      />
      <p role="status" className="text-sm text-text-muted">
        {t("mcp.settings.toolCount", { count: selected.size })}
      </p>
      {limit && (
        <Alert variant="warning">{t("mcp.settings.toolLimit", { limit: MAX_MCP_TOOLS })}</Alert>
      )}
      <div className="max-h-64 space-y-3 overflow-y-auto rounded-md border border-border p-3">
        {visible.map(({ key, tools }) => {
          const names = tools.map(({ name }) => name);
          const count = names.filter((name) => selected.has(name)).length;
          const label = t(`mcp.groups.${key}`);
          return (
            <fieldset key={key} className="flex flex-col gap-2" aria-label={label}>
              <Checkbox
                label={label}
                isSelected={count === names.length}
                isIndeterminate={count > 0 && count < names.length}
                onChange={() => toggle(names, count !== names.length)}
              />
              <div className="ms-5 flex flex-col gap-1">
                {tools.map(({ name, title }) => (
                  <Checkbox
                    key={name}
                    label={name}
                    description={toolDescription(name, t) || title}
                    isSelected={selected.has(name)}
                    onChange={(checked) => toggle([name], checked)}
                  />
                ))}
              </div>
            </fieldset>
          );
        })}
        {!visible.length && <p className="text-sm text-text-muted">{t("mcp.settings.noTools")}</p>}
      </div>
    </div>
  );
}
