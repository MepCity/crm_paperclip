"use client";

import type { PersonalHome as Home, HomeComponent } from "@crm/core/home-pages/model";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { ApiProvider } from "@/lib/api/client/provider";
import { HomeWidgets } from "@/modules/client-code/offered-widgets";
import { HomeKiosks } from "@/modules/kiosks/offered-kiosks";
import { chooseHomePage, saveOwnHomePage } from "./actions";
import { HomeBuilder } from "./home-builder";
import { HomeCanvas } from "./home-canvas";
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

/** The page of the signed-in person, and the choice of another one once there is a choice. */
export function PersonalHome({
  orgSlug,
  userName,
  home,
}: {
  orgSlug: string;
  userName: string;
  home: Home;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { current } = home;
  const names = new Map(home.pages.map((page) => [page.id, homePageName(page, t)]));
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
    <div className="min-h-full bg-surface" data-testid="home-canvas">
      {home.offersChoice && (
        <header className="flex flex-wrap items-center gap-3 border-b border-border px-8 py-3">
          <p className="grow text-lg font-semibold">{t("homePages.welcome", { name: userName })}</p>
          {current.id === "own" && !editing && (
            <Button variant="secondary" onPress={() => setEditing(true)}>
              {t("homePages.customize")}
            </Button>
          )}
          <MenuTrigger>
            <Button
              variant="secondary"
              isDisabled={pending || editing}
              aria-label={t("homePages.switcher", { name })}
            >
              {name}
              <Icons.chevronDown aria-hidden className="size-3" />
            </Button>
            <Menu
              aria-label={t("homePages.choose")}
              selectionMode="single"
              selectedKeys={[current.id]}
              onAction={(key) => choose(String(key))}
            >
              {home.pages.map(({ id }) => (
                <MenuItem key={id} id={id}>
                  {names.get(id)}
                </MenuItem>
              ))}
            </Menu>
          </MenuTrigger>
        </header>
      )}
      {problem && (
        <p role="alert" className="px-8 pt-3 text-sm text-danger">
          {problem}
        </p>
      )}
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        {current.id === "start" ? (
          <HomeOnboarding orgSlug={orgSlug} userName={userName} onSkip={() => choose("own")} />
        ) : editing ? (
          <OwnEditor orgSlug={orgSlug} home={home} onClose={() => setEditing(false)} />
        ) : current.components.length ? (
          <section aria-label={name} className="px-8 py-6">
            <HomeCanvas key={current.id} orgSlug={orgSlug} components={current.components} />
          </section>
        ) : (
          <p className="py-24 text-center text-text-muted">{t("homePages.emptyOwn")}</p>
        )}
      </ApiProvider>
      {!editing && <HomeKiosks orgSlug={orgSlug} />}
      {!editing && <HomeWidgets orgSlug={orgSlug} />}
    </div>
  );
}
