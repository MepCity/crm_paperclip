"use client";

import "@/components/parts.css";

import {
  type ComponentProps,
  Fragment,
  isValidElement,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
} from "react";
import {
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  type MenuProps as AriaMenuProps,
  SubmenuTrigger as AriaSubmenuTrigger,
  composeRenderProps,
  Header,
  type MenuItemProps,
  MenuSection,
  MenuTrigger,
  Popover,
  RootMenuTriggerStateContext,
  Separator,
  type SubmenuTriggerProps,
} from "react-aria-components";
import { Button, type ButtonProps } from "./button";
import { laterModuleProps, type ModuleKey, useLaterModule } from "./later-module";

export { MenuSection, MenuTrigger };

/**
 * `openSubmenu` receives the key of the submenu trigger node, which the collection generates
 * unless an id is given; it is not the id of the trigger's `MenuItem`. A trigger whose item is
 * a later-module item gets a marked id so the blocked `openSubmenu` below can refuse it,
 * whatever the focus or hover state is when the hover timer fires.
 */
const LATER_MODULE_TRIGGER_SUFFIX = "::later-module-trigger";

export function SubmenuTrigger(props: SubmenuTriggerProps) {
  const item = props.children[0];
  const itemProps = isValidElement<{ id?: unknown; laterModule?: ModuleKey }>(item)
    ? item.props
    : undefined;
  if (itemProps?.laterModule && itemProps.id != null) {
    const triggerProps = {
      ...props,
      id: `${String(itemProps.id)}${LATER_MODULE_TRIGGER_SUFFIX}`,
    } as SubmenuTriggerProps;
    return <AriaSubmenuTrigger {...triggerProps} />;
  }
  return <AriaSubmenuTrigger {...props} />;
}

/** The heading of a `MenuSection`. */
export function MenuHeading({ children }: { children: ReactNode }) {
  return <Header className="px-3 pt-2 pb-1 text-sm text-text-muted">{children}</Header>;
}

export function MenuGroup(
  props: Pick<ComponentProps<typeof MenuSection>, "children" | "aria-label">,
) {
  return <MenuSection {...props} />;
}

export function MenuDivider({
  className = "my-(--size-record-menu-inset)",
}: {
  className?: string;
} = {}) {
  return <Separator className={`h-px w-full bg-border ${className}`} />;
}

/** The rows of a `Submenu`; `appearance` follows the menu it opens from. */
export function SubmenuRows({ rows }: { rows: NonNullable<MenuAction["submenu"]> }) {
  return rows.map((row) => (
    <Fragment key={row.id}>
      {row.separatorBefore ? <MenuDivider /> : null}
      <MenuItem
        id={row.id}
        appearance="measured"
        onAction={row.onAction}
        isDisabled={row.isDisabled}
        textValue={row.label}
      >
        <span className="block max-w-80 truncate" title={row.label}>
          {row.label}
        </span>
      </MenuItem>
    </Fragment>
  ));
}

export function MenuButton(props: ButtonProps) {
  return <Button variant="secondary" {...props} />;
}

interface RootMenuTriggerStateWithBlockedKeys {
  openSubmenu?: (triggerKey: string, level: number) => void;
  __laterModuleBlockedKeys?: Set<string>;
}

export function MenuItem<T extends object>({
  variant = "default",
  appearance = "default",
  className,
  laterModule,
  unavailableReason,
  ref: forwardedRef,
  onAction,
  ...props
}: MenuItemProps<T> & {
  variant?: "default" | "danger";
  appearance?: "default" | "measured" | "record";
  laterModule?: ModuleKey;
  /** Says why a `laterModule` row does nothing, in place of the general reason. */
  unavailableReason?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const rootMenuTriggerState = useContext(
    RootMenuTriggerStateContext,
  ) as RootMenuTriggerStateWithBlockedKeys | null;

  if (laterModule && rootMenuTriggerState) {
    if (!rootMenuTriggerState.__laterModuleBlockedKeys) {
      rootMenuTriggerState.__laterModuleBlockedKeys = new Set<string>();
    }
    if (props.id != null) {
      rootMenuTriggerState.__laterModuleBlockedKeys.add(String(props.id));
    }
    const origOpenSubmenu = rootMenuTriggerState.openSubmenu?.bind(rootMenuTriggerState);
    if (
      origOpenSubmenu &&
      !rootMenuTriggerState.openSubmenu?.name?.includes("blockedOpenSubmenu")
    ) {
      const blockedOpenSubmenu = (triggerKey: string, level: number) => {
        const keyStr = String(triggerKey);
        if (
          keyStr.endsWith(LATER_MODULE_TRIGGER_SUFFIX) ||
          rootMenuTriggerState.__laterModuleBlockedKeys?.has(keyStr)
        ) {
          return;
        }

        if (typeof document !== "undefined") {
          const activeEl = document.activeElement;
          const isActionOnNormalItem = Boolean(
            activeEl &&
              activeEl.getAttribute("role") === "menuitem" &&
              !activeEl.hasAttribute("data-later-module"),
          );

          if (isActionOnNormalItem) {
            return origOpenSubmenu(triggerKey, level);
          }

          if (activeEl?.hasAttribute("data-later-module")) {
            return;
          }

          const hoveredLater =
            document.querySelector("[data-later-module][data-hovered]") ??
            document.querySelector("[data-later-module]:hover");
          if (hoveredLater) {
            return;
          }
        }

        return origOpenSubmenu(triggerKey, level);
      };
      rootMenuTriggerState.openSubmenu = blockedOpenSubmenu;
    }
  }

  const laterRef = useLaterModule(laterModule, forwardedRef, {
    blockSubmenuArrows: true,
    reason: unavailableReason,
  });

  return (
    <AriaMenuItem
      {...props}
      {...(laterModule ? laterModuleProps(laterModule, unavailableReason) : {})}
      ref={laterRef}
      onAction={laterModule ? undefined : onAction}
      onHoverChange={laterModule ? () => {} : props.onHoverChange}
      className={composeRenderProps(
        className,
        (extra) =>
          `cursor-default outline-none data-disabled:opacity-50 ${appearance === "record" ? "flex items-center h-(--size-menu-item-height) rounded-(--radius-record-menu-row) px-(--size-record-menu-text-inset) text-md font-normal" : appearance === "measured" ? "flex items-center gap-(--size-menu-label-gap) min-h-(--size-menu-item-height) rounded-md px-(--size-menu-inset) text-md font-normal" : "rounded-sm px-3 py-2 text-md font-normal"} ` +
          `data-focused:bg-surface-hover data-hovered:bg-surface-hover data-open:bg-surface-hover ` +
          `data-focus-visible:ring-2 data-focus-visible:ring-inset data-focus-visible:ring-focus-ring ` +
          `${variant === "danger" ? "text-danger" : "text-text"} ${extra ?? ""}`,
      )}
    />
  );
}

export interface MenuAction {
  /** Visual indicator for entries without submenu content. */
  submenuIndicator?: boolean;
  submenu?: readonly {
    id: string;
    label: string;
    laterModule?: ModuleKey;
    onAction?: () => void;
    accent?: boolean;
    isDisabled?: boolean;
    /** Draws a divider above the row. */
    separatorBefore?: boolean;
  }[];
  /** Marks the row with the sparkle of the newer tools. */
  accent?: boolean;
  /** Draws a divider above the row (Activities Actions menu, MEP-590 row 40). */
  separatorBefore?: boolean;
  id: string;
  label: string;
  onAction: () => void;
  isDisabled?: boolean;
  /** Why the action cannot run. The row is dimmed and shows the reason as its tooltip. */
  unavailableReason?: string;
  laterModule?: ModuleKey;
}

const measuredMenuClass = "p-(--size-menu-inset) outline-none";

function menuPopoverClass(
  widthClass: string,
  appearance: "default" | "measured" | "record",
  tall = false,
  { notch = false, splitScroll = false }: { notch?: boolean; splitScroll?: boolean } = {},
) {
  const heightAndOverflow = splitScroll
    ? "flex max-h-[min(80vh,var(--size-views-menu-max-height))] flex-col overflow-hidden"
    : notch
      ? "overflow-visible"
      : `${appearance === "record" ? "max-h-screen" : tall ? "max-h-[80vh]" : "max-h-80"} overflow-auto`;
  return (
    `crm-menu-popover ${widthClass} ${appearance === "measured" ? "bg-menu-surface" : "bg-surface"} max-w-full ` +
    "rounded-md " +
    `${heightAndOverflow} border border-border shadow-(--shadow-popup) outline-none`
  );
}

/**
 * Content of a `SubmenuTrigger`: the submenu popover and its menu, in the measured row
 * style. Placement defaults to the submenu trigger and can be overridden for flyouts.
 * `list-views.md` › View Settings popover measures the parent popover only, so the
 * submenu sizes to its rows.
 */
export function Submenu<T extends object>({
  ariaLabel,
  placement,
  ...props
}: AriaMenuProps<T> & {
  ariaLabel: string;
  placement?: ComponentProps<typeof Popover>["placement"];
}) {
  return (
    <Popover
      {...(placement ? { placement } : {})}
      className={menuPopoverClass("w-max", "measured")}
    >
      <AriaMenu {...props} aria-label={ariaLabel} className={measuredMenuClass} />
    </Popover>
  );
}

export function Menu<T extends object>({
  width,
  appearance = "default",
  placement,
  offset,
  notch = false,
  header,
  shouldCloseOnInteractOutside,
  widthPx,
  popoverClassName,
  tall,
  anchor,
  isNonModal,
  ...props
}: AriaMenuProps<T> & {
  /** Opens the menu at an element that is not a `MenuTrigger` button, until `onClose`. */
  anchor?: { ref: RefObject<HTMLElement | null>; onClose: () => void };
  /** Keeps the trigger interactive while an anchored menu is open. */
  isNonModal?: boolean;
  /** Lifts the 320px height cap so a long list does not show a scrollbar that narrows the rows. */
  tall?: boolean;
  /** Measured outer width in px; overrides the named `width` (Activities Actions menu). */
  widthPx?: number;
  popoverClassName?: string;
  width?: "create" | "actions" | "settings" | "columnOptions" | "views" | "viewTypes";
  appearance?: "default" | "measured" | "record";
  placement?: ComponentProps<typeof Popover>["placement"];
  offset?: number;
  /** Renders an 8px upward pointer notch at the top-right edge pointing at the trigger. */
  notch?: boolean;
  header?: ReactNode;
  /** Lets a nested submenu popover count as inside the menu (it portals outside it). */
  shouldCloseOnInteractOutside?: (element: Element) => boolean;
}) {
  const splitScroll = width === "views";
  const widthClass =
    appearance === "record"
      ? "w-(--size-record-menu-width)"
      : width === "create"
        ? "w-(--size-popover-import-width)"
        : width === "actions"
          ? "w-(--size-popover-actions-width)"
          : width === "settings"
            ? "w-(--size-popover-settings-width)"
            : width === "columnOptions"
              ? "w-(--size-popover-column-options-width)"
              : width === "views"
                ? "w-(--size-popover-views-width)"
                : width === "viewTypes"
                  ? "w-(--size-popover-view-types-width)"
                  : appearance === "measured"
                    ? "w-(--size-menu-width)"
                    : "w-48";
  const popoverClass = menuPopoverClass(widthClass, appearance, tall, { notch, splitScroll });
  return (
    <Popover
      placement={placement ?? "bottom end"}
      isNonModal={isNonModal}
      offset={offset ?? (appearance === "record" ? 0 : undefined)}
      className={popoverClassName ? `${popoverClass} ${popoverClassName}` : popoverClass}
      {...(widthPx ? { style: { width: widthPx } } : {})}
      {...(anchor
        ? {
            triggerRef: anchor.ref,
            isOpen: true,
            onOpenChange: (open: boolean) => {
              if (!open) anchor.onClose();
            },
          }
        : {})}
      {...(shouldCloseOnInteractOutside ? { shouldCloseOnInteractOutside } : {})}
    >
      {notch ? (
        <span
          aria-hidden="true"
          data-menu-notch
          className="pointer-events-none absolute size-(--size-settings-menu-notch) rotate-45 border-border bg-menu-surface"
        />
      ) : null}
      {header && (
        <div className="shrink-0 border-b border-border p-3 text-md text-text">{header}</div>
      )}
      <AriaMenu
        {...(anchor ? { autoFocus: "first" as const, onClose: anchor.onClose } : {})}
        {...props}
        className={
          splitScroll
            ? "flex min-h-0 flex-1 flex-col overflow-hidden p-0 outline-none"
            : appearance === "record"
              ? "py-(--size-menu-inset) px-(--size-record-menu-inset-inline) outline-none"
              : appearance === "measured"
                ? notch
                  ? `${measuredMenuClass} max-h-80 overflow-auto`
                  : measuredMenuClass
                : "px-1 py-(--size-menu-inset) outline-none"
        }
      />
    </Popover>
  );
}
