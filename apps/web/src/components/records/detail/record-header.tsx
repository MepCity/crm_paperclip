"use client";

import type { RecordShare } from "@crm/core/records/record-shares";
import { Fragment } from "react";
import { SharedMark } from "@/components/records/sharing/shared-mark";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import {
  Menu,
  type MenuAction,
  MenuDivider,
  MenuGroup,
  MenuItem,
  MenuTrigger,
  Submenu,
  SubmenuRows,
  SubmenuTrigger,
} from "@/components/ui/menu";
import { useUiLanguage } from "@/i18n/client-provider";
import { moduleSuffixLabel, useRecordLabel } from "@/i18n/record-labels";

export type RecordCommand = {
  id: string;
  label: string;
  variant?: "primary" | "secondary";
  isDisabled?: boolean;
  laterModule?: ModuleKey;
  /** Attached dropdown segment (e.g. Reschedule Call); label is its accessible name. */
  splitLabel?: string;
  /** Rows the split segment opens as a menu; without them the segment is a plain button. */
  splitMenu?: readonly { id: string; label: string; onAction: () => void }[];
} & (
  | { href: string; onPress?: never; menu?: never }
  | { href?: never; onPress?: () => void; menu?: never }
  | {
      href?: never;
      onPress?: never;
      menu: readonly { id: string; label: string; onAction: () => void }[];
    }
);
export interface RecordMenuGroup {
  id: string;
  items: readonly (Omit<MenuAction, "onAction"> & { onAction?: () => void })[];
}
type RecordAction = { id: string; label: string; onPress: () => void };
/** The buttons that an organization made for the page: one stands alone, more share a menu. */
export interface RecordCustomButtons {
  buttons: readonly RecordAction[];
  menuLabel: string;
  /** Under the buttons in the menu, for people who may set them up. */
  links: readonly RecordAction[];
}
export interface RecordHeaderProps {
  title: string;
  subtitle?: string;
  subtitleLaterModule?: ModuleKey;
  subtitleHref?: string;
  portraitIcon?: import("react").ComponentType<import("react").SVGProps<SVGSVGElement>>;
  /** Draws the picture of the record in the tile, or the icon it is given. */
  renderPortrait?: (icon: import("react").ReactNode) => import("react").ReactNode;
  back: { label: string } & (
    | { href: string; onPress?: never }
    | { href?: never; onPress: () => void }
  );
  commands?: readonly RecordCommand[];
  customButtons?: RecordCustomButtons;
  menuGroups?: readonly RecordMenuGroup[];
  /** The "…" menu opens: time to read what its submenus list. */
  onMenuOpen?: () => void;
  moreLabel: string;
  previousLabel: string;
  nextLabel: string;
  previousHref?: string;
  nextHref?: string;
  tagsContent?: import("react").ReactNode;
  showPortrait?: boolean;
  /** "inline" draws the portrait icon backgroundless at title height; default "tile". */
  portraitAppearance?: "tile" | "inline" | "initial";
  showRecordNavigation?: boolean;
  /** Static glyph before the title (activities variant). */
  titleGlyph?: import("@/components/ui/icon").Icon;
  titleHref?: string;
  titleSuffix?: string;
  /** Marks a locked record, and names the mark. */
  lockedLabel?: string;
  /** How the record is shared with others; nothing for one that is not. */
  shared?: RecordShare["type"] | null;
}

/** Lets the keyboard shortcuts find the command (`components/display/keyboard-shortcuts.tsx`). */
const shortcutOf = ({ id }: RecordCommand) =>
  id === "edit" || id === "send-email"
    ? { "data-shortcut": id === "edit" ? "edit" : "sendEmail" }
    : {};

export function RecordHeader({
  title,
  subtitle,
  subtitleLaterModule,
  subtitleHref,
  portraitIcon: PortraitIcon,
  renderPortrait = (icon) => icon,
  showPortrait = true,
  portraitAppearance = "tile",
  showRecordNavigation = true,
  back,
  commands = [],
  customButtons,
  menuGroups = [],
  onMenuOpen,
  moreLabel,
  previousLabel,
  nextLabel,
  previousHref,
  nextHref,
  tagsContent,
  titleGlyph: TitleGlyph,
  titleHref,
  titleSuffix,
  lockedLabel,
  shared,
}: RecordHeaderProps) {
  const recordLabel = useRecordLabel();
  const language = useUiLanguage();
  const inlinePortrait = showPortrait && portraitAppearance === "inline";
  const initialPortrait = portraitAppearance === "initial";
  const subtitleClass = initialPortrait
    ? "text-(length:--text-control) font-normal"
    : "text-md font-normal";
  const groups = menuGroups.filter((group) => group.items.length > 0);
  const backIcon = <Icons.arrowLeft aria-hidden className="w-4 h-auto" />;
  const accessibleTitle = subtitle ? `${title} - ${subtitle}` : title;
  return (
    <header
      data-record-header
      className="flex shrink-0 flex-wrap items-center gap-y-2 min-h-(--size-record-header-height) py-2 border-b border-panel-border bg-surface pr-(--size-record-header-end)"
    >
      <div className="flex shrink-0 items-center justify-center w-(--size-record-back-region)">
        {back.href ? (
          <Link href={back.href} variant="recordNavigation" size="compact" aria-label={back.label}>
            {backIcon}
          </Link>
        ) : (
          <Button
            variant="recordNavigation"
            size="compact"
            aria-label={back.label}
            onPress={back.onPress}
          >
            {backIcon}
          </Button>
        )}
      </div>
      {showPortrait && !inlinePortrait ? (
        <div
          data-record-portrait
          aria-hidden
          className={`shrink-0 size-(--size-record-portrait) overflow-hidden rounded-md ${
            initialPortrait ? "bg-(--color-record-initial) text-text-strong" : "bg-bg text-avatar"
          }`}
        >
          {renderPortrait(
            initialPortrait ? (
              <span className="grid size-full place-items-center text-2xl font-semibold">
                {Array.from(title.trim())[0]?.toLocaleUpperCase(language)}
              </span>
            ) : PortraitIcon ? (
              <PortraitIcon className="h-full w-full" />
            ) : (
              <Icons.recordPortrait className="h-full w-full" />
            ),
          )}
        </div>
      ) : null}
      {lockedLabel ? (
        <Icons.lock
          role="img"
          aria-label={lockedLabel}
          className="ml-2 size-4 shrink-0 text-warning"
        />
      ) : null}
      {shared ? (
        <SharedMark type={shared} className="ml-2 size-4 shrink-0 text-text-muted" />
      ) : null}
      <div
        // The commands move under a title that would get less room than this.
        className={`min-w-0 flex-[1_1_min(150px,50%)] ${showPortrait ? "ml-(--size-record-title-gap)" : ""} mr-3`}
      >
        <h1
          className={`min-w-0 wrap-anywhere text-text${TitleGlyph || inlinePortrait ? " flex items-center gap-2" : ""}`}
          title={accessibleTitle}
          aria-label={accessibleTitle}
        >
          {inlinePortrait ? (
            <span data-record-portrait aria-hidden className="shrink-0 size-6 text-text">
              {PortraitIcon ? (
                <PortraitIcon className="h-full w-full" />
              ) : (
                <Icons.recordPortrait className="h-full w-full" />
              )}
            </span>
          ) : null}
          {TitleGlyph ? (
            <TitleGlyph
              aria-hidden
              data-record-title-glyph
              data-record-portrait
              className="size-4 shrink-0"
            />
          ) : null}
          <span className="min-w-0">
            {titleHref ? (
              <Link href={titleHref} className="text-2xl font-bold hover:underline">
                {title}
              </Link>
            ) : (
              <span className="text-2xl font-bold">{title}</span>
            )}
            {titleSuffix ? (
              <span className="text-md font-normal text-text" data-record-title-suffix>
                {moduleSuffixLabel(titleSuffix, recordLabel)}
              </span>
            ) : null}
            {subtitle ? (
              <>
                <span
                  className={`${subtitleClass} mx-(--size-record-title-separator-gap)`}
                  aria-hidden
                >
                  -
                </span>
                {subtitleLaterModule ? (
                  <Link href="#" laterModule={subtitleLaterModule} className={subtitleClass}>
                    {subtitle}
                  </Link>
                ) : subtitleHref ? (
                  <Link href={subtitleHref} className={subtitleClass}>
                    {subtitle}
                  </Link>
                ) : (
                  <span className={subtitleClass}>{subtitle}</span>
                )}
              </>
            ) : null}
          </span>
        </h1>
        {tagsContent}
      </div>
      <div
        data-record-commands
        className="ms-auto flex max-w-full flex-wrap items-center gap-(--size-button-gap)"
      >
        {commands.map((command) => {
          const variant = command.variant === "primary" ? "recordPrimary" : "recordSecondary";
          if (command.menu) {
            return (
              <MenuTrigger key={command.id}>
                <Button
                  variant={variant}
                  size="record"
                  isDisabled={command.isDisabled}
                  laterModule={command.laterModule}
                  className="inline-flex items-center gap-1"
                >
                  <span>{command.label}</span>
                  <Icons.chevronDown aria-hidden className="h-4 w-4" />
                </Button>
                <Menu appearance="record" aria-label={command.label}>
                  <MenuGroup>
                    {command.menu.map((item) => (
                      <MenuItem
                        key={item.id}
                        id={item.id}
                        appearance="record"
                        onAction={item.onAction}
                      >
                        {item.label}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                </Menu>
              </MenuTrigger>
            );
          }
          if (command.splitLabel) {
            return (
              <div key={command.id} data-record-split className="flex items-center">
                {command.href ? (
                  <Link
                    href={command.href}
                    variant={variant}
                    size="record"
                    isDisabled={command.isDisabled}
                    laterModule={command.laterModule}
                    {...shortcutOf(command)}
                    className="rounded-r-none"
                  >
                    {command.label}
                  </Link>
                ) : (
                  <Button
                    variant={variant}
                    size="record"
                    onPress={command.onPress}
                    isDisabled={command.isDisabled}
                    laterModule={command.laterModule}
                    {...shortcutOf(command)}
                    className="rounded-r-none"
                  >
                    {command.label}
                  </Button>
                )}
                {command.splitMenu ? (
                  <MenuTrigger>
                    <Button
                      variant={variant}
                      size="actions"
                      aria-label={command.splitLabel}
                      isDisabled={command.isDisabled}
                      className="rounded-l-none border-l border-l-white/40"
                    >
                      <Icons.chevronDown aria-hidden className="h-4 w-4" />
                    </Button>
                    <Menu appearance="record" aria-label={command.splitLabel}>
                      <MenuGroup>
                        {command.splitMenu.map((item) => (
                          <MenuItem
                            key={item.id}
                            id={item.id}
                            appearance="record"
                            onAction={item.onAction}
                          >
                            {item.label}
                          </MenuItem>
                        ))}
                      </MenuGroup>
                    </Menu>
                  </MenuTrigger>
                ) : (
                  <Button
                    variant={variant}
                    size="actions"
                    aria-label={command.splitLabel}
                    isDisabled={command.isDisabled}
                    laterModule={command.laterModule}
                    className="rounded-l-none border-l border-l-white/40"
                  >
                    <Icons.chevronDown aria-hidden className="h-4 w-4" />
                  </Button>
                )}
              </div>
            );
          }
          return command.href ? (
            <Link
              key={command.id}
              href={command.href}
              variant={variant}
              size="record"
              isDisabled={command.isDisabled}
              laterModule={command.laterModule}
              {...shortcutOf(command)}
            >
              {command.label}
            </Link>
          ) : (
            <Button
              key={command.id}
              variant={variant}
              size="record"
              onPress={command.onPress}
              isDisabled={command.isDisabled}
              laterModule={command.laterModule}
              {...shortcutOf(command)}
            >
              {command.label}
            </Button>
          );
        })}
        {customButtons ? <CustomButtons {...customButtons} /> : null}
        {groups.length > 0 && (
          <MenuTrigger onOpenChange={(open) => open && onMenuOpen?.()}>
            <Button variant="recordSecondary" size="actions" aria-label={moreLabel}>
              <Icons.ellipsis aria-hidden className="h-4 w-4 text-text-strong" />
            </Button>
            <Menu
              appearance="record"
              widthPx={language === "tr" ? 360 : undefined}
              aria-label={moreLabel}
            >
              {groups.map((group, index) => (
                <Fragment key={group.id}>
                  {index > 0 && <MenuDivider />}
                  <MenuGroup>
                    {group.items.map((item) =>
                      item.submenu ? (
                        <SubmenuTrigger key={item.id}>
                          <MenuItem id={item.id} appearance="record" textValue={item.label}>
                            <span className="min-w-0 flex-1 whitespace-nowrap" title={item.label}>
                              {item.label}
                            </span>
                            <Icons.chevronRight aria-hidden className="h-3 w-3 shrink-0" />
                          </MenuItem>
                          <Submenu ariaLabel={item.label} placement="left top">
                            <SubmenuRows rows={item.submenu} />
                          </Submenu>
                        </SubmenuTrigger>
                      ) : (
                        <MenuItem
                          key={item.id}
                          id={item.id}
                          appearance="record"
                          onAction={item.onAction}
                          isDisabled={item.isDisabled}
                          laterModule={item.laterModule}
                          unavailableReason={item.unavailableReason}
                        >
                          <span className="block whitespace-nowrap" title={item.label}>
                            {item.label}
                          </span>
                        </MenuItem>
                      ),
                    )}
                  </MenuGroup>
                </Fragment>
              ))}
            </Menu>
          </MenuTrigger>
        )}
        {showRecordNavigation ? (
          <>
            <RecordArrow href={previousHref} label={previousLabel} direction="previous" />
            <RecordArrow href={nextHref} label={nextLabel} direction="next" />
          </>
        ) : null}
      </div>
    </header>
  );
}

function CustomButtons({ buttons, menuLabel, links }: RecordCustomButtons) {
  const [first] = buttons;
  if (!first) return null;
  if (buttons.length === 1)
    return (
      <Button variant="recordSecondary" size="record" onPress={first.onPress}>
        {first.label}
      </Button>
    );
  return (
    <div data-record-split className="flex items-center">
      <Button
        variant="recordSecondary"
        size="record"
        onPress={first.onPress}
        className="rounded-r-none"
      >
        <span className="block max-w-[155px] truncate" title={first.label}>
          {first.label}
        </span>
      </Button>
      <MenuTrigger>
        <Button
          variant="recordSecondary"
          size="actions"
          aria-label={menuLabel}
          className="rounded-l-none border-l-0"
        >
          <Icons.chevronDown aria-hidden className="h-4 w-4" />
        </Button>
        <Menu appearance="record" aria-label={menuLabel}>
          <MenuGroup>
            {buttons.map(({ id, label, onPress }) => (
              <MenuItem key={id} id={id} appearance="record" textValue={label} onAction={onPress}>
                <span className="truncate" title={label}>
                  {label}
                </span>
              </MenuItem>
            ))}
          </MenuGroup>
          {links.length ? <MenuDivider /> : null}
          {links.length ? (
            <MenuGroup>
              {links.map(({ id, label, onPress }) => (
                <MenuItem key={id} id={id} appearance="record" textValue={label} onAction={onPress}>
                  <span className="text-primary">{label}</span>
                </MenuItem>
              ))}
            </MenuGroup>
          ) : null}
        </Menu>
      </MenuTrigger>
    </div>
  );
}

function RecordArrow({
  href,
  label,
  direction,
}: {
  href?: string;
  label: string;
  direction: "previous" | "next";
}) {
  const Icon =
    direction === "previous" ? Icons.recordHeaderChevronLeft : Icons.recordHeaderChevronRight;
  const icon = <Icon aria-hidden className="h-6 w-6 text-text-strong" />;
  return href ? (
    <Link
      href={href}
      variant="recordNavigation"
      size="compact"
      aria-label={label}
      className="h-6 w-6"
    >
      {icon}
    </Link>
  ) : (
    <Button
      variant="recordNavigation"
      size="compact"
      aria-label={label}
      isDisabled
      className="h-6 w-6"
    >
      {icon}
    </Button>
  );
}
