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
import { useOpenComponent } from "@/modules/ui-builder/open-component";
import { fetchButtonAddress, fetchButtons } from "./api";
import { useOpener } from "./use-opener";

export interface PlacedButtons {
  at(place: ButtonPlace, relatedList?: string): readonly OfferedButton[];
  press(button: OfferedButton, press: ButtonPress): void;
}
const NONE: PlacedButtons = { at: () => [], press: () => {} };

/** The buttons of a module that the reader may use. Without an answer the page has none. */
export function useCustomButtons(orgSlug: string | null | undefined, module: string) {
  const open = useOpener();
  const latest = useRef(open);
  latest.current = open;
  const openComponent = useOpenComponent();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["custom-buttons", orgSlug, module],
    queryFn: () => fetchButtons(orgSlug ?? "", module),
    enabled: Boolean(orgSlug),
    retry: false,
  });
  return useMemo<PlacedButtons>(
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
              // A page of its own beside this one, so that a form keeps what was typed.
              if (button.componentId)
                openComponent({
                  orgSlug,
                  title: button.name,
                  opening: { from: { kind: "button", module, id: button.id }, press },
                  // An open form keeps what was typed.
                  onClosed:
                    "form" in press ? undefined : () => void queryClient.invalidateQueries(),
                });
              else if (button.webTabId)
                window.open(
                  moduleTabPath(orgSlug, "WebTabs", button.webTabId),
                  "_blank",
                  "noopener",
                );
              else
                void latest.current(button.opensTab, () =>
                  fetchButtonAddress(orgSlug, module, button.id, press),
                );
            },
          }
        : NONE,
    [data, orgSlug, module, openComponent, queryClient],
  );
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
