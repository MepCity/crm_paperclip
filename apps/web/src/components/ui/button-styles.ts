export const buttonStyles = {
  /* record-detail.md > Related-list card > Card shell (Attach). */
  relatedAction: "font-semibold rounded-md bg-primary-subtle text-primary border border-primary",
  recordSelector:
    "font-normal rounded-md bg-surface text-text border border-(--color-control-border)",
  recordPrimary:
    "font-semibold rounded-md bg-primary bg-linear-to-b from-(--color-primary-gradient-start) to-(--color-record-primary-end) text-primary-text data-disabled:opacity-50",
  recordSecondary:
    "font-normal rounded-md bg-surface bg-linear-to-b from-(--color-record-secondary-start) to-(--color-record-secondary-end) text-text border border-(--color-button-border)",
  recordNavigation:
    "rounded-md bg-transparent text-text data-disabled:text-(--color-record-arrow-disabled) data-disabled:opacity-100!",
  rail: "rounded-md bg-transparent text-rail-text font-semibold data-hovered:bg-rail-surface-raised data-pressed:bg-rail-item-active",
  icon: "rounded-md bg-transparent text-text-muted data-hovered:bg-surface-hover data-pressed:bg-surface-pressed",
  railIcon:
    "rounded-md bg-transparent text-rail-text data-hovered:bg-rail-surface-raised data-pressed:bg-rail-item-active",
  avatar: "rounded-full bg-avatar text-text font-semibold data-hovered:bg-surface-hover",
  primary:
    "font-semibold rounded-md bg-primary bg-linear-to-b from-(--color-primary-gradient-start) to-(--color-primary-gradient-end) text-primary-text data-hovered:bg-none data-hovered:bg-primary-hover data-pressed:bg-none data-pressed:bg-primary-pressed data-disabled:bg-none! data-disabled:bg-(--color-primary-disabled)! data-disabled:opacity-100!",
  success:
    "font-semibold rounded-md bg-success! text-success-text data-hovered:bg-success-hover! data-pressed:bg-success-pressed!",
  secondary:
    "font-semibold rounded-md bg-surface bg-linear-to-b from-(--color-button-gradient-start) to-(--color-button-gradient-end) text-text border border-(--color-button-border) shadow-sm data-hovered:bg-none data-hovered:bg-surface-hover data-pressed:bg-none data-pressed:bg-surface-pressed",
  /* list-views.md › Selection toolbar: the four record-action buttons are regular weight, carry
     their own gradient and show no shadow. */
  selection:
    "font-normal rounded-md bg-surface bg-linear-to-b from-(--color-selection-button-gradient-start) to-(--color-selection-button-gradient-end) text-text border border-(--color-button-border)",
  ghost:
    "font-semibold rounded-md bg-transparent text-text data-hovered:bg-surface-hover data-pressed:bg-surface-pressed",
  danger:
    "font-semibold rounded-md bg-danger text-danger-text data-hovered:bg-danger-hover data-pressed:bg-danger-pressed",
  unsavedDialogStay:
    "font-normal rounded-(--radius-create-menu) bg-surface bg-linear-to-b from-(--color-unsaved-dialog-stay-start) to-(--color-unsaved-dialog-stay-end) text-(--color-unsaved-dialog-stay-text) border border-(--color-unsaved-dialog-stay-border) shadow-none data-hovered:bg-none data-hovered:from-(--color-unsaved-dialog-stay-start) data-hovered:to-(--color-unsaved-dialog-stay-end) data-hovered:bg-surface-hover data-pressed:bg-none data-pressed:from-(--color-unsaved-dialog-stay-start) data-pressed:to-(--color-unsaved-dialog-stay-end) data-pressed:bg-surface-pressed",
  unsavedDialogLeave:
    "font-semibold rounded-(--radius-create-menu) bg-linear-to-b from-(--color-unsaved-dialog-leave-start) to-(--color-unsaved-dialog-leave-end) text-(--color-unsaved-dialog-leave-text) data-hovered:bg-none data-hovered:from-(--color-unsaved-dialog-leave-start) data-hovered:to-(--color-unsaved-dialog-leave-end) data-pressed:bg-none data-pressed:from-(--color-unsaved-dialog-leave-start) data-pressed:to-(--color-unsaved-dialog-leave-end)",
};

const smallPopupButton =
  "h-(--size-popover-sort-button-height) rounded-(--radius-popup-button)! px-(--size-popup-button-padding-inline) py-0 text-sm";

export const buttonSizes = {
  relatedAction: smallPopupButton,
  cardSelector:
    "h-(--size-list-filter-button-height) min-w-(--size-record-column-selector-width) text-sm pl-2.5 pr-1 py-0 gap-1.5",
  pageSelector:
    "h-(--size-record-page-selector-height) w-(--size-record-page-selector-width) text-md px-3 py-0 gap-3",
  pageAction:
    "h-(--size-button-ellipsis-height) min-w-(--size-record-page-action-width) text-md px-[13px] py-0",
  record: "h-(--size-button-ellipsis-height) text-md px-(--size-form-action-padding-inline) py-0",
  compact: "p-0 text-md",
  selector: "p-0 text-base",
  avatar: "p-0 text-xs",
  listFilter:
    "h-(--size-list-filter-button-height) min-w-(--size-list-filter-button-width) text-md p-0",
  listIcon: "h-(--size-list-view-icon) w-(--size-list-view-icon) text-sm p-0",
  listToolbar: "h-(--size-button-split-height) text-md px-3 py-0",
  listSelection: "h-(--size-button-ellipsis-height) text-md px-3 py-0",
  settings: "h-(--size-settings-action-height) text-sm font-semibold! px-3 py-0",
  toolbar: "h-(--size-button-split-height) text-sm px-3 py-0",
  splitPrimary:
    "h-(--size-button-split-height) text-md ps-(--size-button-split-padding-start) pe-(--size-button-split-padding-end) py-0",
  splitArrow: "h-(--size-button-split-height) w-(--size-button-split-arrow) text-sm p-0",
  actions: "h-(--size-button-ellipsis-height) w-(--size-button-ellipsis-width) text-sm p-0",
  formAction: "h-(--size-form-action-height) text-md px-(--size-form-action-padding-inline) py-0",
  popup: smallPopupButton,
  selectUserFooter:
    "box-border h-(--size-form-action-height) min-h-(--size-form-action-height) p-0 text-md font-semibold",
  sm: "text-sm px-3 py-1.5",
  md: "text-md px-4 py-2",
};

const BORDERED_VARIANTS = new Set<keyof typeof buttonStyles>([
  "secondary",
  "recordSecondary",
  "recordSelector",
  "relatedAction",
  "selection",
  "unsavedDialogStay",
]);

/**
 * Resolves the size class for a variant. Form and record command buttons measure 14 px
 * from outer edge to text: bordered variants carry a 1 px border so their CSS padding
 * is 13 px (14 px incl. border), while borderless variants keep 14 px padding.
 */
export function buttonSizeClass(
  variant: keyof typeof buttonStyles,
  size: keyof typeof buttonSizes,
): string {
  const base = buttonSizes[size];
  if ((size === "formAction" || size === "record") && BORDERED_VARIANTS.has(variant)) {
    return base.replace(
      "px-(--size-form-action-padding-inline)",
      "px-[calc(var(--size-form-action-padding-inline)-1px)]",
    );
  }
  return base;
}
