"use client";

import type { AudienceChoices, AudienceSubject } from "@crm/core/audience/model";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Dialog, Heading, Modal } from "react-aria-components";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { AudiencePicker } from "@/modules/audience/audience-picker";
import { saveAudience } from "./actions";
import { CopyAddress } from "./copy-address";
import { McpTags } from "./mcp-screen";
import {
  CLIENTS,
  configurationFile,
  type McpClientId,
  type ServerCard,
  STEPS,
  toolDescription,
} from "./model";

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-md font-semibold text-text">{title}</h3>
      {children}
    </section>
  );
}

function Steps({ client, configuration }: { client: McpClientId; configuration: string }) {
  const t = useUiTranslations();
  return (
    <>
      <h4 className="mb-3 text-md font-semibold text-text">{t("mcp.manual")}</h4>
      <ol className="flex flex-col gap-4">
        {STEPS.map((step, index) => (
          <li key={step} className="flex gap-3">
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-hover text-sm"
            >
              {index + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
              <p className="font-semibold">{t(`mcp.clients.${client}.steps.${step}.title`)}</p>
              <p className="break-words">{t(`mcp.clients.${client}.steps.${step}.text`)}</p>
              {client === "desktop" && step === "one" && (
                <Alert variant="warning">{t("mcp.clients.desktop.steps.one.note")}</Alert>
              )}
              {client === "editor" && step === "two" && (
                <pre className="whitespace-pre-wrap break-all rounded bg-surface-hover p-3 text-sm">
                  {configuration}
                </pre>
              )}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

function AccessList({
  orgSlug,
  server,
  choices,
}: {
  orgSlug: string;
  server: ServerCard;
  choices: AudienceChoices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [everybody, setEverybody] = useState(server.audience === null);
  const [chosen, setChosen] = useState<readonly AudienceSubject[]>(server.audience ?? []);
  const [state, setState] = useState<{ busy?: boolean; saved?: boolean; problem?: string }>({});
  const change = (work: () => void) => {
    work();
    setState({});
  };
  const save = async () => {
    // An empty list would shut the server for everybody, whoever saves it by mistake.
    if (!everybody && !chosen.length) return setState({ problem: t("mcp.access.none") });
    setState({ busy: true });
    const answer = await saveAudience(orgSlug, server.id, everybody ? null : chosen);
    if (answer.status === "error") return setState({ problem: answer.message });
    setState({ saved: true });
    router.refresh();
  };
  return (
    <Part title={t("mcp.access.title")}>
      <p className="text-sm text-text-muted">{t("mcp.access.text")}</p>
      <RadioGroup
        label={t("mcp.access.title")}
        hideLabel
        options={[
          { value: "everybody", label: t("mcp.access.everybody") },
          { value: "chosen", label: t("mcp.access.chosen") },
        ]}
        value={everybody ? "everybody" : "chosen"}
        onChange={(value) => change(() => setEverybody(value === "everybody"))}
      />
      {!everybody && (
        <AudiencePicker
          choices={choices}
          value={chosen}
          onChange={(value) => change(() => setChosen(value))}
        />
      )}
      {state.problem && <Alert variant="danger">{state.problem}</Alert>}
      <div className="flex items-center gap-3">
        <Button variant="secondary" isPending={state.busy ?? false} onPress={() => void save()}>
          {t("mcp.access.save")}
        </Button>
        <span role="status" className="text-sm text-text-muted">
          {state.saved ? t("mcp.access.saved") : ""}
        </span>
      </div>
    </Part>
  );
}

/** Everything about one server, in a panel on the right. */
export function ServerDetails({
  orgSlug,
  server,
  url,
  choices,
  onClose,
}: {
  orgSlug: string;
  server: ServerCard;
  url: string;
  choices: AudienceChoices | null;
  onClose(): void;
}) {
  const t = useUiTranslations();
  return (
    <DialogOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      placement="right"
    >
      <Modal className="fixed inset-y-0 right-0 flex w-full max-w-xl flex-col border-l border-border bg-surface shadow-2xl">
        <Dialog className="flex min-h-0 flex-1 flex-col outline-hidden">
          <header className="flex items-center gap-3 border-b border-border px-5 py-4">
            <Button variant="icon" aria-label={t("common.actions.close")} onPress={onClose}>
              <Icons.close className="size-5" aria-hidden />
            </Button>
            <Heading slot="title" className="break-all text-lg font-semibold text-text">
              {server.name}
            </Heading>
          </header>
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-5">
            {!server.allowed && <Alert variant="warning">{t("mcp.notAllowed")}</Alert>}
            <Part title={t("mcp.url")}>
              <div className="flex items-center gap-2 rounded border border-border px-3 py-1">
                <code className="min-w-0 flex-1 break-all text-sm">{url}</code>
                <CopyAddress url={url} />
              </div>
            </Part>
            <Part title={t("mcp.about")}>
              <p className="text-sm text-text">
                {server.key === "own" ? server.description : t(`mcp.servers.${server.key}.about`)}
              </p>
            </Part>
            <Part title={t("mcp.tagsTitle")}>
              <McpTags tags={server.tags} />
            </Part>
            <Part title={t("mcp.toolsTitle")}>
              <p className="text-sm text-text-muted">
                {t("mcp.toolsText", { count: server.tools.length })}
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {server.tools.map(({ name, access, title }) => (
                  <li key={name}>
                    <code className="font-semibold">{name}</code>
                    {(toolDescription(name, t) || title) &&
                      `: ${toolDescription(name, t) || title}`}
                    {access === "execute" && ` (${t("mcp.changes")})`}
                  </li>
                ))}
              </ul>
            </Part>
            <ConnectionHelp name={server.name} url={url} />
            {choices && <AccessList orgSlug={orgSlug} server={server} choices={choices} />}
          </div>
        </Dialog>
      </Modal>
    </DialogOverlay>
  );
}

export function ConnectionHelp({ name, url }: { name: string; url: string }) {
  const t = useUiTranslations();
  return (
    <Part title={t("mcp.chooseClient")}>
      <Tabs>
        <TabList aria-label={t("mcp.chooseClient")}>
          {CLIENTS.map((client) => (
            <Tab key={client} id={client}>
              {t(`mcp.clients.${client}.name`)}
            </Tab>
          ))}
        </TabList>
        {CLIENTS.map((client) => (
          <TabPanel key={client} id={client}>
            <Steps client={client} configuration={configurationFile({ name, url })} />
          </TabPanel>
        ))}
      </Tabs>
    </Part>
  );
}
