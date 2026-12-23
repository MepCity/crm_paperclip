"use client";

import type { ButtonPress, OfferedButton } from "@crm/core/custom-actions";
import type { ButtonPlace } from "@crm/core/custom-actions/limits";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
} from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleTabPath } from "@/lib/crm-paths";
import { useKiosk } from "@/modules/kiosks/run-dialog";
import { useOpenComponent } from "@/modules/ui-builder/open-component";
import { fetchButtonAddress, fetchButtons, startButton } from "./api";
import { useFunctionRun } from "./function-run";
import { useOpener } from "./use-opener";

export interface PlacedButtons {
  at(place: ButtonPlace, relatedList?: string): readonly OfferedButton[];
  press(button: OfferedButton, press: ButtonPress): void;
}
const NONE: PlacedButtons = { at: () => [], press: () => {} };

/**
 * The buttons of a module that the reader may use, and the window a function or kiosk shows. The
 * page draws the window. Without an answer the page has no buttons.
 */
export function useCustomButtons(
  orgSlug: string | null | undefined,
  module: string,
): readonly [PlacedButtons, ReactNode] {
  const queryClient = useQueryClient();
  /** Whether the button was pressed on a form, which keeps what is typed into it. */
  const onForm = useRef(false);
  // A function or kiosk can have changed anything on the page.
  const onClosed = () =>
    void queryClient.invalidateQueries({ refetchType: onForm.current ? "none" : "active" });
  const open = useOpener();
  const openComponent = useOpenComponent();
  const kiosk = useKiosk({ orgSlug: orgSlug ?? "", onClosed });
  const functions = useFunctionRun(onClosed);
  const now = {
    open,
    openKiosk: kiosk.open,
    runFunction: functions.run,
    openComponent: (request: Parameters<typeof openComponent>[0]) =>
      openComponent({ ...request, onClosed }),
  };
  const latest = useRef(now);
  latest.current = now;
  const { data } = useQuery({
    queryKey: ["custom-buttons", orgSlug, module],
    queryFn: () => fetchButtons(orgSlug ?? "", module),
    enabled: Boolean(orgSlug),
    retry: false,
  });
  const buttons = useMemo<PlacedButtons>(
    () =>
      data?.length && orgSlug
        ? {
            at: (place, relatedList) =>
              data.filter(
                (button) =>
                  button.place === place &&
                  (relatedList === undefined || button.relatedList === relatedList),
              ),
            press: (button, press) => {
              onForm.current = "form" in press;
              const start = (fresh?: boolean) =>
                startButton(orgSlug, module, button.id, press, fresh);
              if (button.action === "function")
                void latest.current.runFunction(button.name, async () => {
                  const outcome = await start();
                  if ("result" in outcome) return outcome.result;
                  throw new Error("The button does something else now.");
                });
              else if (button.action === "kiosk")
                latest.current.openKiosk(button.name, async (fresh) => {
                  const outcome = await start(fresh);
                  if ("kiosk" in outcome) return outcome.kiosk;
                  throw new Error("The button does something else now.");
                });
              // A page of its own beside this one, so that a form keeps what was typed.
              else if (button.componentId)
                latest.current.openComponent({
                  orgSlug,
                  title: button.name,
                  opening: { from: { kind: "button", module, id: button.id }, press },
                });
              else if (button.webTabId)
                window.open(
                  moduleTabPath(orgSlug, "WebTabs", button.webTabId),
                  "_blank",
                  "noopener",
                );
              else
                void latest.current.open(button.opensTab, () =>
                  fetchButtonAddress(orgSlug, module, button.id, press),
                );
            },
          }
        : NONE,
    [data, orgSlug, module],
  );
  return [
    buttons,
    <>
      {functions.dialog}
      {kiosk.dialog}
    </>,
  ];
}

const PlacedButtonsContext = createContext<PlacedButtons>(NONE);
/** Hands the buttons of a page to its rows and related lists. */
export const PlacedButtonsProvider = PlacedButtonsContext.Provider;
export const usePlacedButtons = () => useContext(PlacedButtonsContext);

/** Buttons that stand side by side; the others wait in a menu. */
const VISIBLE = 2;
export const splitButtons = (buttons: readonly OfferedButton[]) => ({
  shown: buttons.slice(0, VISIBLE),
  rest: buttons.slice(VISIBLE),
});

export function ButtonRow({
  buttons,
  variant = "secondary",
  size,
  isDisabled,
  onPress,
}: {
  buttons: readonly OfferedButton[];
  variant?: ComponentProps<typeof Button>["variant"];
  size?: ComponentProps<typeof Button>["size"];
  isDisabled?: boolean;
  onPress: (button: OfferedButton) => void;
}): ReactNode {
  const t = useUiTranslations();
  const { shown, rest } = splitButtons(buttons);
  if (!shown.length) return null;
  return (
    <>
      {shown.map((button) => (
        <Button
          key={button.id}
          variant={variant}
          size={size}
          isDisabled={isDisabled}
          className="whitespace-nowrap"
          onPress={() => onPress(button)}
        >
          {button.name}
        </Button>
      ))}
      {rest.length ? (
        <MenuTrigger>
          <Button
            variant={variant}
            size={size}
            isDisabled={isDisabled}
            aria-label={t("customActions.buttons.more")}
          >
            <Icons.chevronDown aria-hidden className="h-4 w-4" />
          </Button>
          <Menu aria-label={t("customActions.buttons.more")}>
            {rest.map((button) => (
              <MenuItem key={button.id} id={button.id} onAction={() => onPress(button)}>
                {button.name}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
      ) : null}
    </>
  );
}
