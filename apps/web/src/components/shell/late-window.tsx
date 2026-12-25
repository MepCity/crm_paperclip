"use client";

import { type ComponentType, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";

/** Usually the code is there before anybody would notice a wait. */
const SHOW_WAIT_MS = 200;

/**
 * A window whose code is fetched when it opens. A slow connection shows that it is on its way.
 * When the code cannot be fetched the page stays as it is, with everything typed into it, and the
 * person may try again: `React.lazy` would keep the failure and give the whole page up for it.
 */
export function lateWindow<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  leave: (props: Props) => void,
  /** What the message is about: a window over the page, or the page itself. */
  what: "window" | "page" = "window",
) {
  let ready: ComponentType<Props> | undefined;
  const fetchCode = async () => {
    ready ??= await load();
  };

  function LateWindow(props: Props) {
    const t = useUiTranslations();
    const [state, setState] = useState<"started" | "slow" | "failed" | "ready">(
      ready ? "ready" : "started",
    );
    const opener = useRef<Element | null>(null);
    useEffect(() => {
      // Fetched by another one, or early, between the first picture and here.
      if (ready) {
        setState("ready");
        return;
      }
      opener.current = document.activeElement;
      let shown = true;
      const show = (next: typeof state) => {
        clearTimeout(timer);
        if (shown) setState(next);
      };
      const timer = setTimeout(() => show("slow"), SHOW_WAIT_MS);
      fetchCode().then(
        () => show("ready"),
        () => show("failed"),
      );
      return () => {
        shown = false;
        clearTimeout(timer);
      };
    }, []);

    if (state === "failed")
      return (
        <ConfirmDialog
          isOpen
          title={t(`common.${what}NotLoaded`)}
          message={t(`common.${what}NotLoadedHint`)}
          confirmLabel={t("common.actions.retry")}
          cancelLabel={t("common.actions.close")}
          onConfirm={fetchCode}
          onOpenChange={() => {
            if (!ready) return leave(props);
            // Closed after a successful retry. The window comes once the focus is back where it
            // was, for that is where the window will leave it.
            setState("started");
            requestAnimationFrame(() => {
              if (opener.current instanceof HTMLElement) opener.current.focus();
              setState("ready");
            });
          }}
        />
      );
    const Window = ready;
    if (Window && state === "ready") return <Window {...props} />;
    return state === "slow" ? (
      <span className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
        <Spinner className="h-8 w-8 text-primary" />
      </span>
    ) : null;
  }
  /** Fetches the code early; a failure is told when the window opens. */
  LateWindow.prepare = () => void fetchCode().catch(() => {});
  return LateWindow;
}
