"use client";

import { Fragment } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { keyNames, keysInUse, SHORTCUT_GROUPS } from "@/lib/display/shortcuts";
import { useDisplay } from "./display-provider";
import { useActionName } from "./shortcut-names";

/** Keys the way they are printed on a keyboard: `Z` then `/`. */
export function Keys({ keys }: { keys: string }) {
  const t = useUiTranslations();
  if (!keys) return <span className="text-sm text-text-muted">{t("display.shortcut.noKeys")}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-sm text-text">
      {keyNames(keys).map((press, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the keys are pressed in this order.
        <Fragment key={index}>
          {index ? <span className="text-text-muted">{t("display.shortcut.then")}</span> : null}
          {press.map((one) => (
            <kbd
              key={one}
              className="min-w-6 rounded border border-border bg-surface-hover px-1.5 py-0.5 text-center font-mono text-xs"
            >
              {one}
            </kbd>
          ))}
        </Fragment>
      ))}
    </span>
  );
}

/** The actions with their keys, by group; tabs the person cannot open are left out. */
export function useShortcutGroups() {
  const name = useActionName();
  const keys = keysInUse(useDisplay().settings.shortcutKeys);
  const groups = Object.entries(SHORTCUT_GROUPS) as [
    keyof typeof SHORTCUT_GROUPS,
    readonly string[],
  ][];
  return groups.map(([id, actions]) => ({
    id,
    actions: [
      ...actions,
      ...(id === "tabs"
        ? Object.keys(keys).filter((action) => action.startsWith("tab:") && keys[action])
        : []),
    ].flatMap((action) => {
      const label = name(action);
      return label ? [{ action, label, keys: keys[action] ?? "" }] : [];
    }),
  }));
}

/** What the keys do, opened with a shortcut itself. */
export function ShortcutsDialog({
  orgSlug,
  isOpen,
  onOpenChange,
}: {
  orgSlug: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useUiTranslations();
  const groups = useShortcutGroups();
  return (
    <ModalOverlay
      isDismissable
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="max-h-full w-full max-w-2xl overflow-auto rounded-lg border border-border bg-surface p-6 shadow-lg">
        <Dialog className="outline-none" data-testid="shortcuts-dialog">
          <div className="flex items-center justify-between">
            <Heading slot="title" className="text-lg font-semibold text-text">
              {t("display.shortcut.title")}
            </Heading>
            <Button
              variant="icon"
              size="compact"
              aria-label={t("common.actions.close")}
              onPress={() => onOpenChange(false)}
            >
              <Icons.close aria-hidden className="size-4" />
            </Button>
          </div>
          <div className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {groups.map(({ id, actions }) => (
              <section key={id}>
                <h3 className="mb-2 text-sm font-semibold text-text">
                  {t(`display.shortcut.${id}`)}
                </h3>
                <dl className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 text-sm">
                  {actions.map(({ action, label, keys }) => (
                    <div key={action} className="contents">
                      <dt className="text-text">{label}</dt>
                      <dd>
                        <Keys keys={keys} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          <Link
            href={`/crm/${orgSlug}/settings/accessibility`}
            onPress={() => onOpenChange(false)}
            className="mt-4 inline-block text-sm"
          >
            {t("display.shortcut.settings")}
          </Link>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
