"use client";

import type { PersonalHome as Home, HomeComponent } from "@crm/core/home-pages/model";
import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { isSettingsPageAllowed } from "@/components/shell/nav";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access";
import type { ActionState } from "@/lib/action";
import { ApiProvider } from "@/lib/api/client/provider";
import { logoPath } from "@/lib/logo-path";
import { FULL_SCREEN_CLASS, useFullScreen } from "@/lib/use-full-screen";
import { HomeWidgets } from "@/modules/client-code/offered-widgets";
import { reorderHomePage } from "@/modules/home-pages/actions";
import { HomeKiosks } from "@/modules/kiosks/offered-kiosks";
import { chooseHomePage, orderClassicHome, saveOwnHomePage } from "./actions";
import { HomeBuilder } from "./home-builder";
import { HomeCanvas, HomeReorder } from "./home-canvas";
import { HomeOnboarding } from "./home-onboarding";
import { homePageName } from "./home-text";

function OwnEditor({ orgSlug, home, onClose }: { orgSlug: string; home: Home; onClose(): void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [components, setComponents] = useState<HomeComponent[]>([...home.current.components]);
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [changed] = useChanged(components);
  const unsaved = useUnsavedChanges(changed);

  async function save(next: readonly HomeComponent[] | null) {
    setBusy(true);
    setProblem(null);
    const result = await saveOwnHomePage(orgSlug, home.revision, next).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    if (result.status === "error") {
      setBusy(false);
      setResetting(false);
      return setProblem(result.message);
    }
    await unsaved.settle();
    router.refresh();
    onClose();
  }

  return (
    <div className="space-y-4 px-8 py-4">
      <div className="flex justify-end gap-2">
        <Button variant="secondary" isDisabled={busy} onPress={() => setResetting(true)}>
          {t("homePages.reset")}
        </Button>
        <Button variant="secondary" isDisabled={busy} onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button isDisabled={busy} onPress={() => void save(components)}>
          {t("common.actions.save")}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <HomeBuilder orgSlug={orgSlug} components={components} onChange={setComponents} />
      {resetting && (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setResetting(false)}
          title={t("homePages.resetTitle")}
          message={t("homePages.resetText")}
          confirmLabel={t("homePages.reset")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          onConfirm={() => save(null)}
        />
      )}
      {unsaved.dialog}
    </div>
  );
}

/** Reads every component of the page again. */
function RefreshAll({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const client = useQueryClient();
  return (
    <Button
      variant="icon"
      aria-label={t("homePages.refreshAll")}
      onPress={() => void client.invalidateQueries({ queryKey: ["home", orgSlug] })}
    >
      <Icons.refresh className="size-4" aria-hidden />
    </Button>
  );
}

/**
 * What can be done with the page that is shown. One's own is changed here; a shared one is changed
 * for everybody, by people who may customize home pages. The classic page only takes an order.
 */
function HomeMenu({
  orgSlug,
  home,
  customizes,
  onCustomize,
  onFullScreen,
}: {
  orgSlug: string;
  home: Home;
  /** May change the pages others see too. */
  customizes: boolean;
  onCustomize(): void;
  /** Null while the page fills the screen already. */
  onFullScreen: (() => void) | null;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [reordering, setReordering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { id, components, canvas } = home.current;
  const own = id === "own";
  const classic = id === "classic";
  const changes = own || (customizes && !classic);

  async function save(next: readonly HomeComponent[]) {
    setBusy(true);
    setProblem(null);
    const ids = next.map((component) => component.id);
    const saved = own
      ? saveOwnHomePage(orgSlug, home.revision, next)
      : classic
        ? orderClassicHome(orgSlug, ids)
        : reorderHomePage(orgSlug, id, ids);
    const result = await saved.catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setReordering(false);
    if (result.status === "error") setProblem(result.message);
    else router.refresh();
  }

  return (
    <>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <MenuTrigger>
        <Button
          variant="recordSelector"
          size="record"
          className="w-(--size-button-ellipsis-height) px-0 data-hovered:bg-surface-hover data-pressed:bg-surface-pressed"
          aria-label={t("homePages.more")}
        >
          <Icons.ellipsis className="size-4" aria-hidden />
        </Button>
        <Menu>
          {changes && (
            <MenuItem
              onAction={() =>
                own
                  ? onCustomize()
                  : router.push(
                      canvas
                        ? `/crm/${orgSlug}/settings/canvas/${id}`
                        : `${customizePath(orgSlug)}/${id}`,
                    )
              }
            >
              {t("homePages.addComponent")}
            </MenuItem>
          )}
          {!canvas && (changes || classic) && components.length > 1 && (
            <MenuItem onAction={() => setReordering(true)}>{t("homePages.reorder")}</MenuItem>
          )}
          {onFullScreen && <MenuItem onAction={onFullScreen}>{t("homePages.fullScreen")}</MenuItem>}
        </Menu>
      </MenuTrigger>
      {reordering && (
        <HomeReorder
          orgSlug={orgSlug}
          components={components}
          busy={busy}
          onSave={(next) => void save(next)}
          onCancel={() => setReordering(false)}
        />
      )}
    </>
  );
}

const DesignedHome = dynamic(() =>
  import("@/modules/canvas/designed-home").then((module) => module.DesignedHome),
);

const customizePath = (orgSlug: string) => `/crm/${orgSlug}/settings/home-customization`;
const CUSTOMIZE = "customize";

/** The page of the signed-in person, and the choice of another one. */
export function PersonalHome({
  orgSlug,
  userName,
  home,
  logo = null,
}: {
  orgSlug: string;
  userName: string;
  home: Home;
  /** Of the company; null while it has none. */
  logo?: { version: string; company: string } | null;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { current } = home;
  const customizes = isSettingsPageAllowed("customize-home-page", usePermissions());
  const screen = useFullScreen();
  const names = new Map(home.pages.map((page) => [page.id, homePageName(page, t, userName)]));
  const name = names.get(current.id) ?? "";

  const choose = (id: string) =>
    startTransition(async () => {
      setProblem(null);
      const result = await chooseHomePage(orgSlug, id).catch(
        (): ActionState => ({ status: "error", message: t("common.error") }),
      );
      if (result.status === "error") setProblem(result.message);
      router.refresh();
    });

  return (
    <ApiProvider key={orgSlug} orgSlug={orgSlug}>
      <div
        className={`min-h-full ${current.id === "start" ? "bg-surface" : "bg-bg"} ${screen.on ? FULL_SCREEN_CLASS : ""}`}
        data-testid="home-canvas"
      >
        {current.id !== "start" && (
          <header className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-8">
            {logo && (
              <span className="flex h-(--size-home-logo-height) w-(--size-home-logo-width) shrink-0 items-center justify-center rounded-md border border-border bg-white px-2 py-1">
                {/* biome-ignore lint/performance/noImgElement: a small picture from an access-checked route. */}
                <img
                  src={logoPath(orgSlug, logo.version)}
                  alt={t("homePages.logo", { name: logo.company })}
                  className="max-h-full max-w-full object-contain"
                />
              </span>
            )}
            <p className="grow text-[length:var(--size-home-welcome-font)] font-semibold text-text">
              {t("homePages.welcome", { name: userName })}
            </p>
            {!editing && <RefreshAll orgSlug={orgSlug} />}
            <MenuTrigger>
              <Button
                variant="recordSelector"
                size="record"
                className="w-(--size-home-switcher-width) max-w-full justify-between gap-2 data-hovered:bg-surface-hover data-pressed:bg-surface-pressed"
                isDisabled={pending || editing}
                aria-label={t("homePages.switcher", { name })}
              >
                <span className="truncate">{name}</span>
                <Icons.chevronDown aria-hidden className="size-3 shrink-0 text-text-muted" />
              </Button>
              <Menu
                aria-label={t("homePages.choose")}
                selectionMode="single"
                selectedKeys={[current.id]}
                onAction={(key) =>
                  key === CUSTOMIZE ? router.push(customizePath(orgSlug)) : choose(String(key))
                }
              >
                {home.pages.map(({ id }) => (
                  <MenuItem key={id} id={id}>
                    {names.get(id)}
                  </MenuItem>
                ))}
                {customizes && <MenuDivider />}
                {customizes && (
                  <MenuItem id={CUSTOMIZE}>
                    <span className="flex items-center gap-2 text-primary">
                      {t("homePages.customize")}
                      <Icons.chevronRight aria-hidden className="ml-auto size-3" />
                    </span>
                  </MenuItem>
                )}
              </Menu>
            </MenuTrigger>
            {screen.on && (
              <Button variant="secondary" onPress={screen.leave}>
                {t("dashboards.leaveFullScreen")}
              </Button>
            )}
            {!editing && (
              <HomeMenu
                orgSlug={orgSlug}
                home={home}
                customizes={customizes}
                onCustomize={() => setEditing(true)}
                onFullScreen={screen.on ? null : screen.enter}
              />
            )}
          </header>
        )}
        {problem && (
          <p role="alert" className="px-8 pt-3 text-sm text-danger">
            {problem}
          </p>
        )}
        {current.id === "start" ? (
          <HomeOnboarding orgSlug={orgSlug} userName={userName} onSkip={() => choose("own")} />
        ) : editing ? (
          <OwnEditor orgSlug={orgSlug} home={home} onClose={() => setEditing(false)} />
        ) : current.canvas ? (
          <section aria-label={name} className="px-4 py-6 sm:px-8">
            <DesignedHome
              key={current.id}
              orgSlug={orgSlug}
              home={home}
              definition={current.canvas}
            />
          </section>
        ) : current.components.length ? (
          <section aria-label={name} className="px-8 py-6">
            <HomeCanvas
              key={current.id}
              orgSlug={orgSlug}
              components={current.components}
              activities={home.activities}
              page={{ id: current.id, lists: home.lists }}
            />
          </section>
        ) : (
          <p className="py-24 text-center text-text-muted">{t("homePages.emptyOwn")}</p>
        )}
        {!editing && !current.canvas && <HomeKiosks orgSlug={orgSlug} />}
        {!editing && !current.canvas && <HomeWidgets orgSlug={orgSlug} />}
      </div>
    </ApiProvider>
  );
}
