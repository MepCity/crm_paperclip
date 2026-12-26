"use client";

import type { AudienceChoices, AudienceSubject } from "@crm/core/audience/model";
import type { McpServerChange } from "@crm/core/mcp";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ServerCard } from "./model";
import { updateMcpServer } from "./settings-actions";
import { ToolPicker } from "./tool-picker";

export type EditorMode = "create" | "edit" | "access" | "tools";

export function ServerEditor({
  orgSlug,
  mode,
  server,
  people,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  mode: EditorMode;
  server?: ServerCard;
  people: AudienceChoices["user"];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(server?.name ?? "");
  const [description, setDescription] = useState(server?.description ?? "");
  const [tools, setTools] = useState(() => server?.tools.map(({ name }) => name) ?? []);
  const [openPicker, setOpenPicker] = useState(mode === "tools");
  const [everyone, setEveryone] = useState(server?.audience == null);
  const [selected, setSelected] = useState<AudienceSubject[]>([...(server?.audience ?? [])]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const title = mode === "tools" ? "manage" : mode;
  const details = mode === "edit" || mode === "create";
  const id = server?.id ?? "";
  const close = () => {
    if (!busy) onClose();
  };

  const save = async () => {
    const audience = everyone ? null : selected;
    if (mode !== "tools" && audience?.length === 0) {
      setProblem(t("serverErrors.messages.mcpSelectUsers"));
      return;
    }
    const change: McpServerChange =
      mode === "create"
        ? { kind: mode, name, description, tools, audience }
        : mode === "edit"
          ? { kind: mode, id, name, description, audience }
          : mode === "access"
            ? { kind: mode, id, audience }
            : { kind: mode, id, tools };
    setBusy(true);
    setProblem("");
    try {
      const answer = await updateMcpServer(orgSlug, change);
      if ("id" in answer) onSaved(answer.id);
      else setProblem(answer.status === "error" ? answer.message : t("common.error"));
    } catch {
      setProblem(t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={close} title={t(`mcp.settings.${title}`)} className="max-w-xl">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void save();
        }}
      >
        {details && (
          <>
            <TextField
              label={t("mcp.settings.serverName")}
              value={name}
              onChange={setName}
              isRequired
              maxLength={100}
            />
            <TextArea
              label={t("mcp.settings.description")}
              value={description}
              onChange={setDescription}
              maxLength={2000}
            />
          </>
        )}
        {mode === "create" && (
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              aria-expanded={openPicker}
              onPress={() => setOpenPicker(!openPicker)}
            >
              {t("mcp.settings.pickTools")}
            </Button>
            {!openPicker && <span>{t("mcp.settings.toolCount", { count: tools.length })}</span>}
          </div>
        )}
        {openPicker && <ToolPicker orgSlug={orgSlug} value={tools} onChange={setTools} />}
        {mode !== "tools" && (
          <>
            <RadioGroup
              label={t("mcp.settings.access")}
              value={everyone ? "everyone" : "selected"}
              options={[
                { value: "everyone", label: t("mcp.settings.everyone") },
                { value: "selected", label: t("mcp.settings.selectedUsers") },
              ]}
              onChange={(value) => setEveryone(value === "everyone")}
            />
            {!everyone && (
              <MultiSelect
                id="mcp-selected-users"
                showLabel
                label={t("audience.user")}
                placeholder={t("audience.none")}
                value={selected.filter(({ kind }) => kind === "user").map(({ id }) => id)}
                onChange={(ids) => setSelected(ids.map((id) => ({ id, kind: "user" })))}
                options={people.map(({ id, name }) => ({ id, label: name }))}
              />
            )}
          </>
        )}
        {problem && <Alert variant="danger">{problem}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" isDisabled={busy} onPress={close}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isPending={busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
