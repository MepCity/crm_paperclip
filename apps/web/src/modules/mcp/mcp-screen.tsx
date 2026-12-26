"use client";

import { useState } from "react";
import { DialogTrigger } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { type Icon, Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import { CopyAddress } from "./copy-address";
import { LINKED_CLIENTS, linkParts, type McpPageData, type ServerCard } from "./model";
import { ServerDetails } from "./server-details";

const looks: Record<Exclude<ServerCard["key"], "own" | "global">, { icon: Icon; tone: string }> = {
  insights: { icon: Icons.barChart, tone: "bg-accent-blue/10 text-accent-blue" },
  operations: { icon: Icons.file, tone: "bg-accent-orange/10 text-accent-orange" },
  customization: { icon: Icons.grid, tone: "bg-accent-purple/10 text-accent-purple" },
  automation: { icon: Icons.activity, tone: "bg-danger/10 text-danger" },
};

export function McpTags({ tags }: { tags: ServerCard["tags"] }) {
  const t = useUiTranslations();
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("mcp.tagsTitle")}>
      {tags.map((tag) => (
        <li key={tag} className="rounded bg-surface-hover px-2 py-0.5 text-sm text-text">
          {t(`mcp.tags.${tag}` as "mcp.tags.metrics")}
        </li>
      ))}
    </ul>
  );
}

function InstallMenu({
  server,
  url,
  onOthers,
}: {
  server: ServerCard;
  url: string;
  onOthers(): void;
}) {
  const t = useUiTranslations();
  return (
    <MenuTrigger>
      <Button aria-label={`${t("mcp.install")}: ${server.name}`}>
        {t("mcp.install")}
        <Icons.chevronDown className="ms-2 size-4" aria-hidden />
      </Button>
      <Menu placement="bottom start">
        {LINKED_CLIENTS.map((client) => (
          <MenuItem
            key={client}
            id={client}
            onAction={() =>
              // The address belongs to an application on this computer, not to a page.
              window.location.assign(
                t(`mcp.clients.${client}.link`, linkParts({ name: server.name, url })),
              )
            }
          >
            {t(`mcp.menu.${client}`)}
          </MenuItem>
        ))}
        <MenuItem id="others" onAction={onOthers}>
          {t("mcp.menu.others")}
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
}

function Card({ server, onDetails }: { server: ServerCard; onDetails(): void }) {
  const t = useUiTranslations();
  const { icon: ServerIcon, tone } =
    server.key === "own" || server.key === "global" ? looks.insights : looks[server.key];
  const name = server.key === "own" ? server.name : t(`mcp.servers.${server.key}.name`);
  const description =
    server.key === "own" ? server.description : t(`mcp.servers.${server.key}.text`);
  return (
    <li
      aria-label={name}
      className="group flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 shadow-xs"
    >
      <div className="flex items-start gap-3">
        <span className={`rounded-md p-2 ${tone}`}>
          <ServerIcon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-md font-semibold text-text">{name}</h3>
          {server.key !== "own" && (
            <p className="break-all text-sm text-text-muted">{server.name}</p>
          )}
        </div>
        {server.url && (
          <CopyAddress
            url={server.url}
            className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100"
          />
        )}
      </div>
      {description && <p className="text-sm text-text">{description}</p>}
      <McpTags tags={server.tags} />
      <div className="mt-auto flex items-center gap-3">
        {server.url ? (
          <>
            <InstallMenu server={server} url={server.url} onOthers={onDetails} />
            <Button
              variant="ghost"
              aria-label={`${t("mcp.details")}: ${server.name}`}
              onPress={onDetails}
            >
              {t("mcp.details")}
            </Button>
          </>
        ) : (
          <p className="text-sm text-text-muted">
            {t(server.enabled === false ? "mcp.settings.disabled" : "mcp.later")}
          </p>
        )}
      </div>
    </li>
  );
}

/** The MCP servers with what they are for and how to connect a client to them. */
export function McpScreen({ orgSlug, servers, choices }: McpPageData) {
  const t = useUiTranslations();
  const [open, setOpen] = useState<string | null>(null);
  const shown = servers.find(({ id }) => id === open);
  return (
    <section className="flex flex-col gap-5 p-6" aria-labelledby="mcp-title">
      <div className="flex items-start gap-4">
        <div className="flex-1">
          <h2 id="mcp-title" className="text-lg font-semibold text-text">
            {t("mcp.serversTitle")}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-text-muted">{t("mcp.intro")}</p>
        </div>
        <DialogTrigger>
          <Button variant="icon" aria-label={t("mcp.help")}>
            <Icons.help className="size-5" aria-hidden />
          </Button>
          <Popover title={t("mcp.help")} placement="bottom end">
            <p className="max-w-sm text-sm text-text">{t("mcp.helpText")}</p>
          </Popover>
        </DialogTrigger>
      </div>
      <ul className="grid gap-5 lg:grid-cols-2">
        {servers.map((server) => (
          <Card key={server.id} server={server} onDetails={() => setOpen(server.id)} />
        ))}
      </ul>
      {shown?.url && (
        <ServerDetails
          orgSlug={orgSlug}
          server={shown}
          url={shown.url}
          choices={shown.key === "own" || shown.key === "global" ? null : choices}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
