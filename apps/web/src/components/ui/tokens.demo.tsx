"use client";

import { type ReactNode, useEffect, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";

/**
 * Every token declared in `app/tokens.css`, grouped the same way. The gallery resolves the
 * authored value with `getComputedStyle` so no value is repeated as a literal here.
 * MEP-174 / MEP-237 Address legend baseline offset — tokens.test registry (no 3px width bar —
 * skews /dev/ui ink E2E): "--size-form-field-group-legend-baseline-offset"
 */
const COLOUR_GROUPS = [
  {
    label: "Charts and maps",
    tokens: [
      "--color-chart-1",
      "--color-chart-2",
      "--color-chart-3",
      "--color-chart-4",
      "--color-chart-5",
      "--color-chart-6",
      "--color-chart-7",
      "--color-chart-good",
      "--color-chart-bad",
      "--color-chart-delayed",
      "--color-chart-low",
      "--color-chart-zone",
      "--color-chart-rest",
      "--color-flow-dot",
      "--color-flow-line",
      "--color-flow-line-picked",
      "--color-map-system",
      "--color-map-made",
      "--color-map-subform",
      "--color-map-linking",
      "--color-map-history",
      "--color-map-line",
      "--color-map-frame",
      "--color-map-label",
    ],
  },
  {
    label: "Chat",
    tokens: [
      "--color-chat-border",
      "--color-chat-border-hover",
      "--color-chat-search-border-hover",
      "--color-chat-hover",
      "--color-chat-accent",
      "--color-chat-accent-hover",
      "--color-chat-accent-text",
      "--color-chat-accent-surface",
      "--color-chat-tab",
      "--color-chat-tab-hover",
      "--color-chat-card",
      "--color-chat-card-header",
      "--color-chat-ink-strong",
      "--color-chat-ink",
      "--color-chat-ink-soft",
      "--color-chat-ink-faint",
      "--color-chat-ink-muted",
      "--color-chat-icon",
      "--color-chat-icon-muted",
      "--color-chat-notice",
      "--color-chat-notice-text",
      "--color-chat-badge",
    ],
  },
  {
    label: "Single screens",
    tokens: [
      "--color-board-header",
      "--color-board-header-rule",
      "--color-board-count",
      "--color-ribbon-future",
      "--color-ribbon-future-text",
      "--color-ribbon-overdue",
      "--color-ribbon-overdue-text",
      "--color-ribbon-today",
      "--color-ribbon-today-text",
      "--color-approval-quiet",
      "--color-form-error",
      "--color-surface-muted",
      "--color-switch-quiet",
      "--color-field-soft",
      "--color-required-line",
      "--color-on-accent",
      "--color-help-tab",
      "--color-picture-pink",
      "--color-illustration-line",
      "--color-illustration-fill",
      "--color-illustration-paper",
      "--color-illustration-ink",
      "--color-illustration-quiet",
      "--color-auth-title",
      "--color-auth-street",
      "--color-choice-border",
      "--color-switch-knob-off",
      "--color-calendar-all-day-label",
      "--color-calendar-month-entry-bg",
      "--color-card-table-stripe",
      "--color-card-table-separator",
      "--color-intro-illustration-backdrop",
      "--color-date-picker-outside",
      "--color-settings-nav-border",
      "--color-settings-nav-text",
      "--color-settings-nav-active",
      "--color-settings-nav-pill",
      "--color-sticky-yellow",
      "--color-sticky-orange",
      "--color-sticky-pink",
      "--color-sticky-purple",
      "--color-sticky-blue",
      "--color-sticky-green",
      "--color-sticky-gray",
      "--color-sticky-white",
      "--color-analytics-scope-pill",
      "--color-target-meter-track",
      "--color-target-meter-below",
      "--color-target-meter-needle",
      "--color-target-bar-fill",
      "--color-list-skeleton-bar",
    ],
  },
  {
    label: "Activity forms",
    tokens: [
      "--color-activity-form-lookup",
      "--color-activity-form-switch",
      "--color-activity-form-switch-subdued",
      "--color-call-form-border",
      "--color-call-form-focus",
      "--color-call-form-required",
    ],
  },
  {
    label: "Record forms",
    tokens: [
      "--color-form-required",
      "--color-form-portrait",
      "--color-form-caret",
      "--color-form-input-end",
      "--color-form-portrait-ring",
      "--color-form-client-script",
      "--color-form-client-script-bg",
      "--color-form-client-script-hover",
    ],
  },
  {
    label: "Record detail",
    tokens: [
      "--color-record-primary-end",
      "--color-record-secondary-start",
      "--color-record-secondary-end",
      "--color-record-arrow-disabled",
      "--color-record-tab-selected",
      "--color-record-tab-border",
      "--color-record-rail-toggle-shown",
      "--color-record-rail-toggle-hidden-border",
      "--color-detail-business-handset",
      "--color-detail-business-handset-bg",
      "--color-record-related-highlight",
    ],
  },
  {
    label: "Status ribbon",
    tokens: [
      "--color-status-current",
      "--color-status-terminal-border",
      "--color-status-terminal-fill",
      "--color-status-terminal-icon",
      "--color-status-check",
    ],
  },
  {
    label: "Page, surfaces and ink",
    tokens: [
      "--color-bg",
      "--color-surface",
      "--color-text",
      "--color-text-muted",
      "--color-text-placeholder",
      "--color-border",
    ],
  },
  {
    label: "Primary",
    tokens: [
      "--color-primary",
      "--color-list-row-hover-activities",
      "--color-primary-text",
      "--color-primary-hover",
      "--color-primary-pressed",
      "--color-primary-subtle",
    ],
  },
  {
    label: "Status",
    tokens: [
      "--color-danger",
      "--color-danger-text",
      "--color-danger-hover",
      "--color-danger-pressed",
      "--color-success",
      "--color-success-text",
      "--color-success-hover",
      "--color-success-pressed",
      "--color-warning",
      "--color-warning-text",
      "--color-warning-hover",
      "--color-warning-pressed",
    ],
  },
  {
    label: "Interaction",
    tokens: [
      "--color-surface-hover",
      "--color-surface-pressed",
      "--color-focus-ring",
      "--color-overlay",
      "--color-skeleton-shimmer",
    ],
  },
  {
    label: "Navigation rail",
    tokens: [
      "--color-rail-surface",
      "--color-rail-surface-raised",
      "--color-rail-border",
      "--color-rail-text",
      "--color-rail-danger",
      "--color-rail-icon",
      "--color-rail-placeholder",
      "--color-rail-scrollbar",
      "--color-rail-item-active",
      "--color-rail-item-active-text",
    ],
  },
  {
    label: "Top bar, menu and utility strip",
    tokens: [
      "--color-topbar-surface",
      "--color-topbar-border",
      "--color-menu-surface",
      "--color-menu-icon",
      "--color-utility-border",
      "--color-utility-help",
      "--color-utility-icon",
      "--color-utility-help-start",
      "--color-utility-help-end",
      "--color-utility-help-shade",
      "--color-utility-help-active-shade",
      "--color-utility-help-ink",
      "--color-reminders-header",
      "--color-reminders-header-ink",
      "--color-shell-rail-folder",
      "--color-shell-edge-blue",
      "--color-shell-rail-reports",
      "--color-shell-progress-segment",
      "--color-shell-create-active",
    ],
  },
  {
    label: "Identity marks and accents",
    tokens: [
      "--color-monogram",
      "--color-avatar",
      "--color-accent-blue",
      "--color-accent-orange",
      "--color-accent-pink",
      "--color-accent-purple",
      "--color-accent-amber",
      "--color-accent-yellow",
    ],
  },
  {
    label: "Leads list",
    tokens: [
      "--color-panel-border",
      "--color-row-separator",
      "--color-control-border",
      "--color-button-border",
      "--color-button-gradient-start",
      "--color-button-gradient-end",
      "--color-selection-button-gradient-start",
      "--color-selection-button-gradient-end",
      "--color-primary-gradient-start",
      "--color-primary-gradient-end",
      "--color-primary-divider",
      "--color-primary-disabled",
      "--color-popover-sort-border",
      "--color-surface-selected",
      "--color-surface-active",
      "--color-list-filter-toggle-icon",
      "--color-text-strong",
      "--color-text-disabled",
      "--color-text-empty",
      "--color-detail-timeline-filter-surface",
      "--color-detail-timeline-muted-border",
      "--color-detail-timeline-badge-text",
      "--color-detail-timeline-caret-placeholder",
      "--color-detail-timeline-caret-value",
      "--color-form-portrait",
      "--color-form-field-group-border",
    ],
  },
] as const;

const TEXT_TOKENS = [
  "--text-control",
  "--text-board-total",
  "--text-intro-title",
  "--text-settings-title",
  "--text-settings-body",
  "--text-settings-home-link",
  "--text-settings-audit",
  "--text-2xs",
  "--text-xs",
  "--text-sm",
  "--text-md",
  "--text-base",
  "--text-lg",
  "--text-xl",
  "--text-2xl",
  "--text-3xl",
  "--text-settings-start-title",
  "--text-settings-start-feature",
  "--text-merge-page-title",
  "--text-views-group-heading",
] as const;

const WEIGHT_TOKENS = [
  "--font-weight-board-heading",
  "--font-weight-normal",
  "--font-weight-semibold",
  "--font-weight-bold",
] as const;

/** Adopted roles from typography.md, Recommendation. Values come only from tokens. */
const TYPE_ROLES = [
  {
    role: "Product selector",
    labels: ["Workqueue"],
    size: "--text-base",
    weight: "--font-weight-semibold",
  },
  { role: "Page title", labels: ["Home"], size: "--text-xl", weight: "--font-weight-semibold" },
  {
    role: "Rail fixed link",
    labels: ["Workqueue", "Reports"],
    size: "--text-md",
    weight: "--font-weight-normal",
  },
  {
    role: "Rail active link",
    labels: ["Home"],
    size: "--text-md",
    weight: "--font-weight-semibold",
  },
  {
    role: "Teamspace selector",
    labels: ["Workqueue"],
    size: "--text-base",
    weight: "--font-weight-semibold",
  },
  {
    role: "Group heading",
    labels: ["Integrations"],
    size: "--text-md",
    weight: "--font-weight-semibold",
  },
  {
    role: "Rail child link",
    labels: ["Documents"],
    size: "--text-md",
    weight: "--font-weight-normal",
  },
  {
    role: "Rail Search placeholder",
    labels: ["Search records"],
    size: "--text-md",
    weight: "--font-weight-normal",
  },
  {
    role: "Top-bar search placeholder",
    labels: ["Search records"],
    size: "--text-sm",
    weight: "--font-weight-normal",
  },
  { role: "Menu item", labels: ["Reports"], size: "--text-md", weight: "--font-weight-normal" },
  {
    role: "Utility label",
    labels: ["My Pins"],
    size: "--text-2xs",
    weight: "--font-weight-normal",
  },
  {
    role: "Help utility label",
    labels: ["Help"],
    size: "--text-xs",
    weight: "--font-weight-semibold",
  },
] as const;

const FONT_TOKENS = ["--font-sans", "--font-mono"] as const;

const RADIUS_TOKENS = [
  "--radius-native-select",
  "--radius-settings-card",
  "--radius-activity-form-control",
  "--radius-line-items-frame",
  "--radius-detail-inline-control",
  "--radius-status-control",
  "--radius-sm",
  "--radius-md",
  "--radius-lg",
  "--radius-xl",
  "--radius-full",
  "--radius-form-control",
  "--radius-form-field-group",
  "--radius-create-menu",
  "--radius-create-menu-search",
  "--radius-analytics-control",
] as const;

const SHADOW_TOKENS = [
  "--shadow-reminders",
  "--shadow-sm",
  "--shadow-md",
  "--shadow-lg",
  "--shadow-create-menu-focus",
  "--shadow-form-focus-glow",
  "--shadow-settings-footer",
  "--shadow-detail-inline-edit-focus",
  "--shadow-popup",
  "--shadow-popup-strong",
] as const;

const SIZE_GROUPS = [
  {
    label: "Settings, calendar and dashboard cards",
    tokens: [
      "--size-setup-content-max-width",
      "--size-settings-nav-width",
      "--size-settings-nav-mobile-max",
      "--size-settings-nav-head",
      "--size-settings-nav-search-width",
      "--size-settings-nav-search-height",
      "--size-settings-nav-group",
      "--size-settings-nav-group-icon",
      "--size-settings-nav-link",
      "--size-settings-nav-link-width",
      "--size-settings-nav-link-inset",
      "--size-settings-nav-link-padding",
      "--size-settings-nav-pill-padding",
      "--size-settings-frame-gap",
      "--size-settings-frame-top",
      "--size-settings-page-inset",
      "--size-settings-tab-row",
      "--size-settings-tab-marker",
      "--size-settings-table-row",
      "--size-settings-table-divider",
      "--size-settings-pipeline-illustration",
      "--size-settings-role-connector",
      "--size-setup-card-icon",
      "--size-setup-card-icon-gap",
      "--size-setup-link-font",
      "--size-setup-link-pitch",
      "--size-calendar-heading-row-height",
      "--size-calendar-day-header-height",
      "--size-calendar-sidebar-width",
      "--size-calendar-sidebar-max-width",
      "--size-card-title-font",
      "--size-calendar-month-entry-height",
      "--size-calendar-month-day-font",
      "--size-calendar-month-time-font",
      "--size-home-logo-width",
      "--size-home-logo-height",
      "--size-home-welcome-font",
      "--size-home-switcher-width",
      "--size-card-grid-gap",
      "--size-card-kpi-font",
      "--size-card-comparison-row-height",
      "--size-card-loader-bar-width",
      "--size-card-loader-bar-height",
      "--size-analytics-control-height",
      "--size-analytics-group-select-width",
      "--size-kpi-value-font",
      "--size-kpi-change-font",
      "--size-kpi-relative-font",
      "--size-target-bar-height",
      "--size-quotes-overview-height",
      "--size-booking-tile-label-font",
      "--size-booking-tile-value-font",
      "--size-list-skeleton-bar",
      "--size-list-skeleton-row-pitch",
      "--size-board-header-rule",
      "--size-board-card-line",
      "--size-board-plus",
      "--size-board-footer",
      "--size-intro-margin",
      "--size-intro-illustration",
      "--size-intro-caption-width",
    ],
  },
  {
    label: "Activity forms",
    tokens: [
      "--size-activity-form-field-start",
      "--size-activity-form-field-width",
      "--size-activity-form-strip-height",
      "--size-activity-form-strip-content-offset",
      "--size-activity-form-strip-inset",
      "--size-meeting-window-width",
      "--size-meeting-window-height",
      "--size-meeting-window-field-width",
      "--size-meeting-window-label-width",
      "--size-meeting-window-participant-button",
      "--size-meeting-window-title-inset",
      "--size-meeting-window-title-top",
      "--size-meeting-window-content-inset",
      "--size-meeting-window-content-end",
      "--size-meeting-window-footer-height",
      "--size-meeting-window-footer-inset",
      "--size-call-form-box-left",
      "--size-call-form-box-width",
      "--size-call-form-time-width",
      "--size-call-form-related-height",
      "--size-call-form-reminder-height",
      "--size-call-form-label-width",
      "--size-call-form-label-gap",
      "--size-call-form-required-width",
      "--size-line-items-total-row",
    ],
  },
  {
    label: "Inline record editing",
    tokens: [
      "--size-detail-inline-width",
      "--size-detail-inline-value-inset",
      "--size-detail-inline-halo",
      "--size-detail-inline-action-size",
      "--size-detail-inline-action-icon",
      "--size-detail-inline-action-inset",
      "--size-detail-inline-action-gap",
      "--size-detail-inline-trailing-inset",
      "--size-detail-inline-list-padding",
      "--size-detail-inline-option-height",
      "--size-detail-inline-check-size",
      "--size-detail-inline-check-height",
      "--size-detail-inline-save-check-width",
      "--size-detail-inline-save-check-height",
      "--size-detail-inline-check-gap",
    ],
  },
  {
    label: "Record detail",
    tokens: [
      "--size-record-header-height",
      "--size-record-portrait",
      "--size-record-back-region",
      "--size-record-title-gap",
      "--size-record-title-separator-gap",
      "--size-record-header-end",
      "--radius-record-menu-row",
      "--size-record-rail-width",
      "--size-record-side-panel-width",
      "--size-record-rail-heading-height",
      "--size-record-rail-text-inset",
      "--size-record-tab-row-height",
      "--size-record-tab-top",
      "--size-record-toggle-slot",
      "--size-record-tab-width",
      "--size-record-tab-height",
      "--size-record-tab-inset",
      "--size-record-tab-slice-width",
      "--size-record-tab-slice-height",
      "--size-record-menu-width",
      "--size-record-menu-inset",
      "--size-record-menu-inset-inline",
      "--size-record-menu-text-inset",
      "--size-record-column-selector-width",
      "--size-record-page-selector-width",
      "--size-record-page-selector-height",
      "--size-record-page-action-width",
      "--size-record-page-action-gap",
      "--size-record-page-strip-height",
      "--size-record-scroll-top",
      "--size-record-scroll-right",
      "--size-record-scroll-bottom",
      "--size-record-scroll-footer-gap",
      "--size-record-demo-height",
    ],
  },
  {
    label: "Status ribbon",
    tokens: [
      "--size-status-card-height",
      "--size-status-card-inset",
      "--size-status-band-height",
      "--size-status-chevron-tip",
      "--size-status-stage-inset",
      "--size-status-label-gap",
      "--size-status-stage-thumb",
      "--size-status-terminal-gap",
      "--size-status-terminal-width",
      "--size-status-terminal-height",
      "--size-status-terminal-icon-width",
      "--size-status-terminal-icon-height",
      "--size-status-scroll-width",
      "--size-status-stage-menu-width",
      "--size-status-stage-menu-height",
      "--size-status-stage-search-height",
      "--size-status-terminal-menu-width",
      "--size-status-terminal-search-height",
      "--size-status-pointer-width",
      "--size-status-pointer-height",
      "--size-status-pointer-right",
      "--size-status-option-height",
      "--size-status-option-inset",
      "--size-status-search-icon-inset",
      "--size-status-options-padding",
      "--size-status-check-inset",
      "--size-status-check-width",
      "--size-status-check-height",
      "--size-status-group-inset",
      "--size-status-terminal-options-top",
      "--size-status-terminal-options-bottom",
      "--size-status-terminal-header-height",
      "--size-status-terminal-option-height",
      "--size-status-terminal-divider-top",
      "--size-status-terminal-divider-bottom",
      "--size-status-demo-wide",
      "--size-status-demo-narrow",
    ],
  },
  {
    label: "Shell positions",
    tokens: [
      "--size-topbar-control-gap",
      "--size-rail-nested-row-gap",
      "--size-rail-nested-icon-offset",
      "--size-rail-nested-label-gap",
      "--size-rail-header-top",
      "--size-rail-nav-start",
      "--size-rail-product-caret",
      "--size-rail-product-gap",
      "--size-rail-pinned-region",
      "--size-rail-teamspace-top",
      "--size-rail-teamspace-group-gap",
    ],
  },
  {
    label: "Shell regions",
    tokens: [
      "--size-rail-width",
      "--size-topbar-height",
      "--size-utility-strip-height",
      "--size-topbar-title-inset",
      "--size-rail-width-max",
      "--size-rail-resize-hit",
      "--size-rail-folded-label",
      "--stroke-rail-icon",
      "--size-utility-chat-cell",
      "--size-utility-tool-cell",
      "--size-utility-tool-icon",
      "--size-utility-label",
      "--size-utility-panel-height",
      "--size-reminders-width",
      "--size-reminders-header",
      "--size-recent-items-width",
      "--size-accessibility-panel-width",
      "--size-profile-panel-width",
      "--size-profile-close",
      "--size-shell-progress-height",
      "--size-shell-progress-segment",
    ],
  },
  {
    label: "Rail rows",
    tokens: [
      "--size-rail-row-width",
      "--size-rail-row-height",
      "--size-rail-row-gap",
      "--size-rail-row-pitch",
      "--size-rail-nested-row-pitch",
      "--size-rail-inset",
      "--size-rail-nested-indent",
      "--size-rail-label-gap",
      "--size-rail-icon",
      "--size-rail-group-icon",
      "--size-rail-search-icon",
      "--size-rail-scrollbar-width",
      "--size-rail-group-gap",
    ],
  },
  {
    label: "Rail header and selectors",
    tokens: [
      "--size-rail-header-inset",
      "--size-rail-product-selector-height",
      "--size-rail-product-mark",
      "--size-rail-selector-height",
      "--size-rail-selector-inset",
      "--size-rail-monogram",
      "--size-rail-overflow-trigger",
    ],
  },
  {
    label: "Top bar controls",
    tokens: [
      "--size-topbar-icon",
      "--size-topbar-control-pitch",
      "--size-topbar-quick-create",
      "--size-topbar-avatar",
      "--size-topbar-search-width",
      "--size-topbar-search-height",
      "--size-topbar-search-icon",
    ],
  },
  {
    label: "Menus and popovers",
    tokens: [
      "--size-menu-width",
      "--size-menu-offset",
      "--size-menu-inset",
      "--size-menu-item-height",
      "--size-menu-icon",
      "--size-menu-label-gap",
    ],
  },
  {
    label: "Leads list",
    tokens: [
      "--size-list-inset",
      "--size-list-tab-height",
      "--size-list-pill-width",
      "--size-list-pill-height",
      "--size-list-toolbar-height",
      "--size-list-toolbar-inset-end",
      "--size-list-toolbar-divider-height",
      "--size-list-filter-width",
      "--size-list-filter-max-width",
      "--size-list-filter-resize-hit",
      "--size-list-filter-resize-line",
      "--size-list-filter-resize-grip-width",
      "--size-list-filter-resize-grip-height",
      "--size-list-filter-gap",
      "--size-filter-editor-inset",
      "--size-filter-editor-top-gap",
      "--size-filter-editor-value-gap",
      "--size-filter-date-range-gap",
      "--size-filter-date-unit-width",
      "--size-filter-role-group-width",
      "--size-filter-role-group-height",
      "--size-filter-role-group-search-width",
      "--size-filter-role-group-search-height",
      "--size-filter-address-width",
      "--size-filter-address-location-height",
      "--size-filter-address-radius-height",
      "--size-filter-control-height",
      "--size-filter-operator-gap",
      "--size-filter-range-width",
      "--size-filter-currency-range-height",
      "--size-filter-state-width",
      "--size-filter-choice-width",
      "--size-filter-choice-height",
      "--size-filter-choice-row-height",
      "--size-filter-user-width",
      "--size-filter-user-type-width",
      "--size-filter-user-search-width",
      "--size-filter-user-header-height",
      "--size-filter-user-body-height",
      "--size-filter-user-row-height",
      "--size-filter-control-min-width",
      "--radius-filter-control",
      "--size-filter-operator-list-width",
      "--size-filter-operator-list-height",
      "--size-filter-operator-row-height",
      "--size-filter-operator-list-offset",
      "--size-list-filter-padding",
      "--size-list-filter-search-height",
      "--size-list-filter-search-icon",
      "--size-list-filter-search-icon-inset",
      "--size-list-filter-search-padding",
      "--size-list-filter-search-width",
      "--size-list-filter-search-end-inset",
      "--size-list-filter-title-inset-top",
      "--size-list-filter-title-line",
      "--size-list-filter-group-heading-line",
      "--size-list-filter-heading-to-search",
      "--size-list-filter-search-to-group",
      "--size-list-filter-group-to-row",
      "--size-list-filter-group-gap",
      "--size-list-filter-row-height",
      "--size-list-filter-row-padding",
      "--size-list-filter-label-width",
      "--size-list-filter-chevron-width",
      "--size-list-filter-chevron-height",
      "--size-list-filter-chevron-offset",
      "--size-list-filter-heading-inset",
      "--size-list-filter-button-width",
      "--size-list-filter-button-height",
      "--size-list-filter-toggle-icon-width",
      "--size-list-filter-toggle-icon-height",
      "--size-list-filter-toggle-icon-gap",
      "--radius-list-toolbar-tile",
      "--size-list-header-height",
      "--size-list-header-border",
      "--size-list-header-rule",
      "--size-list-header-rule-offset",
      "--size-list-row-height",
      "--size-list-row-pitch",
      "--size-list-row-pad",
      "--size-list-line-height",
      "--size-list-leading-width",
      "--size-list-leading-pair-width",
      "--size-list-badge-width",
      "--size-list-activity-ribbon-width",
      "--size-list-checkbox-inset",
      "--size-list-checkbox-offset",
      "--size-list-column-width",
      "--size-list-cell-inset",
      "--size-list-settings-width",
      "--size-list-settings-row-width",
      "--size-list-empty-offset",
      "--size-list-footer-height",
      "--size-list-footer-gap-before",
      "--size-list-footer-gap-after",
      "--size-list-footer-end",
      "--size-list-chevron-width",
      "--size-list-chevron-height",
      "--size-list-view-icon",
      "--size-list-view-switcher-gap",
      "--size-list-view-switcher-offset",
      "--size-list-view-type-list",
      "--size-list-view-type-split",
      "--size-list-view-type-grid",
      "--size-list-view-type-chart",
      "--size-list-view-type-connected-width",
      "--size-list-view-type-connected-height",
      "--size-list-view-type-cards-width",
      "--size-list-view-type-cards-height",
      "--size-list-view-type-arrow-width",
      "--size-list-view-type-arrow-height",
      "--color-detail-divider",
      "--size-detail-card-width",
      "--size-detail-card-padding",
      "--size-detail-business-label-width",
      "--size-detail-business-label-value-gap",
      "--size-detail-business-row-pitch",
      "--size-detail-business-handset",
      "--size-detail-details-label-width",
      "--size-detail-details-label-value-gap",
      "--size-detail-details-row-pitch",
      "--size-detail-details-wrapped-row-pitch",
      "--size-detail-column-width",
      "--size-detail-business-min-height",
      "--size-detail-business-padding-block-start",
      "--size-detail-business-padding-block-end",
      "--size-detail-details-toggle-padding-block",
      "--size-detail-details-sections-margin-top",
      "--size-detail-section-title-margin-block",
      "--size-detail-inter-section-gap",
      "--size-detail-audit-line-pitch",
      "--size-detail-multiline-line-pitch",
      "--size-detail-wrapped-link-line-pitch",
      "--size-detail-cap-height",
      "--size-detail-card-width-rail-hidden",
      "--size-detail-column-width-rail-hidden",
      "--size-detail-description-label-width",
      "--size-detail-description-label-extend",
      "--size-detail-field-pencil-size",
      "--size-detail-field-pencil-above-label-cap",
      "--size-list-view-name-width",
      "--size-list-column-lane-width",
    ],
  },
  {
    label: "Buttons, checkbox and dialog",
    tokens: [
      "--size-button-split-height",
      "--size-button-split-arrow",
      "--size-button-gap",
      "--size-button-ellipsis-width",
      "--size-button-ellipsis-height",
      "--size-form-input-height",
      "--size-form-required-bar",
      "--size-form-option-height",
      "--size-form-list-padding",
      "--size-form-country-height",
      "--size-form-owner-height",
      "--size-choice-viewport-inset",
      "--size-form-panel-min-width",
      "--size-form-panel-search-min-width",
      "--size-form-panel-owner-min-width",
      "--size-form-prefix-width",
      "--size-form-prefix-divider-offset",
      "--size-form-prefix-caret-gap",
      "--size-form-caret-width",
      "--size-form-caret-height",
      "--size-form-caret-inset-end",
      "--size-form-input-end",
      "--size-form-input-end-icon",
      "--size-form-currency-prefix-inset",
      "--size-form-currency-divider-gap",
      "--size-form-currency-divider-height",
      "--size-form-currency-divider-top",
      "--size-form-owner-caret-gap",
      "--size-form-panel-inset-inline",
      "--size-form-panel-search-top",
      "--size-form-panel-search-height-owner",
      "--size-form-panel-check-inset",
      "--size-form-panel-owner-check-inset",
      "--size-form-panel-check-width",
      "--size-form-panel-check-height",
      "--size-form-panel-option-text-inset",
      "--size-form-panel-selected-fill-inset",
      "--size-form-panel-selected-fill-height",
      "--size-form-panel-search-icon-inset",
      "--size-form-panel-search-icon-size",
      "--size-form-panel-search-text-inset",
      "--size-form-panel-list-first-gap",
      "--size-form-panel-owner-avatar-inset",
      "--size-form-panel-owner-row-pitch",
      "--size-form-panel-owner-avatar-size",
      "--size-form-panel-owner-name-gap",
      "--size-form-panel-owner-content-top",
      "--size-form-panel-owner-content-bottom",
      "--size-checkbox",
      "--size-checkbox-border",
      "--size-checkbox-label-gap",
      "--size-checkbox-label-line",
      "--size-dialog-width",
      "--size-dialog-height",
      "--size-dialog-padding",
      "--color-confirm-dialog-body",
      "--size-confirm-dialog-padding-block-start",
      "--size-confirm-dialog-padding-inline",
      "--size-confirm-dialog-padding-block-end",
      "--size-confirm-dialog-title-gap",
      "--size-confirm-dialog-message-actions-gap",
      "--size-confirm-dialog-actions-gap",
      "--size-unsaved-dialog-stay-width",
      "--size-unsaved-dialog-leave-width",
      "--color-unsaved-dialog-stay-border",
      "--color-unsaved-dialog-stay-start",
      "--color-unsaved-dialog-stay-end",
      "--color-unsaved-dialog-stay-text",
      "--color-unsaved-dialog-leave-start",
      "--color-unsaved-dialog-leave-end",
      "--color-unsaved-dialog-leave-text",
      "--size-list-selection-counter-width",
      "--size-list-selection-counter-height",
      "--size-list-selection-clear-width",
      "--size-list-selection-clear-height",
      "--size-list-selection-strip-gap",
      "--size-list-selection-button-gap",
      "--size-list-selection-send-email-width",
      "--size-list-selection-tags-width",
      "--size-list-selection-actions-width",
      "--size-list-selection-menu-row-height",
      "--size-list-mass-update-button-width",
      "--size-mass-update-dialog-width",
      "--size-mass-update-dialog-height",
      "--size-mass-update-dialog-padding-inline",
      "--size-mass-update-dialog-title-padding-inline-start",
      "--size-mass-update-dialog-title-line-height",
      "--size-mass-update-dialog-padding-block-start",
      "--size-mass-update-dialog-padding-block-end",
      "--size-mass-update-dialog-title-fields-gap",
      "--size-mass-update-dialog-fields-actions-gap",
      "--size-mass-update-field-selector-width",
      "--size-mass-update-value-width",
      "--size-mass-update-field-gap",
      "--size-mass-update-cancel-width",
      "--size-mass-update-update-width",
      "--size-mass-update-actions-gap",
      "--color-mass-update-value-disabled-fill",
      "--color-mass-update-value-border",
    ],
  },
  {
    label: "List popovers",
    tokens: [
      "--size-popover-view-width",
      "--size-popover-views-width",
      "--size-popover-import-width",
      "--size-popover-actions-width",
      "--size-popover-settings-width",
      "--size-popover-column-options-width",
      "--size-list-menu-row-height",
      "--size-popover-sort-width",
      "--size-popover-sort-height",
      "--size-popover-sort-field-width",
      "--size-popover-sort-field-height",
      "--size-popover-sort-field-top",
      "--size-popover-sort-inset-inline",
      "--size-popover-sort-inset-end",
      "--size-popover-sort-field-gap",
      "--size-popover-sort-label-gap",
      "--size-popover-sort-actions-offset",
      "--size-popover-sort-button-height",
      "--size-popover-sort-button-gap",
      "--size-popover-sort-field-dropdown-width",
      "--size-popover-sort-field-dropdown-height",
      "--size-popover-sort-field-dropdown-list-offset",
      "--size-popover-sort-field-dropdown-list-height",
      "--size-popover-alphabet-width",
      "--size-popover-alphabet-height",
      "--size-popover-alphabet-inset",
      "--size-popover-alphabet-row-width",
      "--size-popover-alphabet-row-height",
    ],
  },
  {
    label: "Record detail timeline",
    tokens: [
      "--size-detail-timeline-width",
      "--size-detail-timeline-subtab-row-height",
      "--size-detail-timeline-subtab-inset",
      "--size-detail-timeline-subtab-padding-inline",
      "--size-detail-timeline-subtab-underline-height",
      "--size-detail-timeline-history-padding-top",
      "--size-detail-timeline-history-padding-inline",
      "--size-detail-timeline-filter-button-width",
      "--size-detail-timeline-filter-button-height",
      "--size-detail-timeline-filter-button-gap",
      "--size-detail-timeline-filter-panel-gap",
      "--size-detail-timeline-filter-panel-padding-block-start",
      "--size-detail-timeline-filter-panel-padding-inline",
      "--size-detail-timeline-filter-panel-padding-bottom",
      "--size-detail-timeline-filter-field-gap",
      "--size-detail-timeline-filter-selector-row-gap",
      "--size-detail-timeline-filter-row2-margin-top",
      "--size-detail-timeline-filter-selector-width",
      "--size-detail-timeline-filter-selector-height",
      "--size-detail-timeline-filter-selector-padding-inline",
      "--size-detail-timeline-filter-caret-width",
      "--size-detail-timeline-filter-caret-height",
      "--size-detail-timeline-filter-caret-inset",
      "--size-detail-timeline-apply-height",
      "--size-detail-timeline-apply-padding-inline",
      "--size-detail-timeline-track-offset",
      "--size-detail-timeline-date-badge-width",
      "--size-detail-timeline-date-badge-height",
      "--size-detail-timeline-date-badge-offset-inline",
      "--size-detail-timeline-connector-height",
      "--size-detail-timeline-track-center",
      "--size-detail-timeline-time-column-end",
      "--size-detail-timeline-event-icon",
      "--size-detail-timeline-event-icon-offset-inline",
      "--size-detail-timeline-event-column-gap",
      "--size-detail-timeline-event-line-height",
      "--size-detail-timeline-event-body-padding-top",
      "--size-detail-timeline-event-row-padding-bottom",
      "--size-detail-timeline-day-gap",
    ],
  },
  {
    label: "Select User dialog",
    tokens: [
      "--size-select-user-panel-max-height",
      "--size-select-user-summary-text-offset",
      "--size-select-user-summary-label-margin-top",
      "--size-select-user-dialog-width",
      "--radius-select-user-dialog-bottom",
      "--radius-popup-button",
      "--radius-create-menu-panel",
      "--radius-switch-track",
      "--size-select-user-dialog-inset",
      "--size-select-user-title-cap-top",
      "--size-select-user-title-cap-inset",
      "--size-select-user-search-top",
      "--size-select-user-search-width",
      "--size-select-user-search-height",
      "--size-select-user-table-top",
      "--size-select-user-table-header-band",
      "--size-select-user-table-header-cap-adjust",
      "--size-select-user-table-header-rule",
      "--size-select-user-table-row-height",
      "--size-select-user-table-row-divider",
      "--size-select-user-table-footer-gap",
      "--size-select-user-dialog-bottom-padding",
      "--size-select-user-done-height",
      "--size-select-user-done-width",
      "--size-select-user-cancel-width",
      "--size-select-user-footer-gap",
      "--size-select-user-summary-search-gap",
      "--size-select-user-summary-label-width",
      "--size-select-user-summary-label-avatar-gap",
      "--size-select-user-summary-avatar-name-gap",
      "--size-select-user-avatar",
      "--size-select-user-radio",
      "--size-select-user-radio-ring-selected",
      "--size-select-user-radio-ring-unselected",
      "--size-select-user-radio-centre",
      "--color-select-user-table-border",
      "--color-select-user-row-divider",
      "--size-select-user-table-radio-inset",
      "--size-select-user-table-radio-row-inset",
      "--size-select-user-table-avatar-row-inset",
      "--size-select-user-table-text-row-inset",
      "--size-select-user-table-radio-column",
      "--size-select-user-table-avatar-column",
      "--size-select-user-table-name-column",
      "--size-select-user-table-role-column",
      "--size-select-user-table-email-column",
      "--size-select-user-table-name-header-inset",
      "--size-select-user-table-avatar-inset",
      "--size-select-user-table-name-text-inset",
    ],
  },
  {
    label: "Create/edit form",
    tokens: [
      "--size-form-layout-subpixel-trim",
      "--size-form-strip-height",
      "--size-form-strip-padding-end",
      "--size-form-card-inset",
      "--size-form-first-title-center",
      "--size-form-first-content-top",
      "--size-form-section-gap",
      "--size-form-section-title-center-above",
      "--size-form-section-title-center-below",
      "--size-form-portrait",
      "--size-form-label-column-left",
      "--size-form-label-column-right",
      "--size-native-select-row",
      "--size-native-select-caret",
      "--size-native-select-picker-inset",
      "--size-native-select-picker-max-height",
      "--size-date-picker-cell",
      "--size-date-picker-inset",
      "--size-form-page-label-column-right",
      "--size-form-label-gap",
      "--size-form-label-line-height",
      "--size-form-label-padding-top",
      "--size-form-label-baseline-offset",
      "--size-form-input-left-width",
      "--size-form-input-right-width",
      "--size-form-input-group-width",
      "--size-form-column-gap",
      "--size-form-input-height",
      "--size-form-row-pitch",
      "--size-form-checkbox-inset-start",
      "--size-form-checkbox-inset-top",
      "--size-form-control-text-padding-top",
      "--size-form-control-padding-inline",
      "--size-form-control-padding-block",
      "--size-form-action-height",
      "--size-form-action-gap",
      "--size-form-action-padding-inline",
      "--size-form-field-group-padding-end",
      "--size-form-field-group-body-top",
      "--size-form-field-group-margin-bottom",
      "--size-form-field-group-legend-inset",
      "--size-form-field-group-legend-padding-start",
      "--size-form-field-group-legend-padding-end",
      "--size-form-input-full-width",
      "--size-form-description-height",
      "--size-form-address-footer-bottom",
      "--size-form-address-radius",
      "--size-form-coordinate-gap",
      "--color-form-clear-address",
      "--color-import-step-active",
      "--color-import-step-idle",
      "--color-import-step-dot",
      "--color-import-browse-background",
      "--color-import-browse-border",
      "--color-task-record-blue",
      "--color-settings-description",
      "--color-settings-storage-notice",
      "--color-settings-help-flag-text",
      "--color-settings-illustration-blob",
      "--color-mail-compose-tab",
      "--color-mail-compose-tab-text",
      "--color-mail-compose-chip",
      "--color-mail-compose-notice",
      "--color-record-initial",
      "--size-form-description-width",
      "--size-form-description-extra-gap",
      "--size-form-description-rule-gap",
    ],
  },
  {
    label: "Global create menu",
    tokens: [
      "--size-create-menu-width",
      "--size-create-menu-height",
      "--size-create-menu-offset",
      "--size-create-menu-column-width",
      "--size-create-menu-inset-inline",
      "--size-create-menu-heading-top",
      "--size-create-menu-search-top",
      "--size-create-menu-search-width",
      "--size-create-menu-search-height",
      "--size-create-menu-list-top",
      "--size-create-menu-list-height",
      "--size-create-menu-row-height",
      "--size-create-menu-row-icon",
      "--size-create-menu-row-icon-inset",
      "--size-create-menu-row-label-gap",
    ],
  },
  {
    label: "Generic spacing",
    tokens: [
      "--space-1",
      "--space-2",
      "--space-3",
      "--space-4",
      "--space-6",
      "--space-8",
      "--size-tooltip-slide",
      "--size-task-title",
      "--size-import-upload-width",
      "--size-import-drop-height",
      "--size-import-step-height",
      "--size-import-step-arrow",
      "--size-report-create-dialog",
      "--size-report-primary-select",
      "--size-report-settings-width",
      "--size-report-preview-heading",
      "--size-settings-filter-caret-width",
      "--size-settings-filter-caret-height",
      "--size-settings-search-width",
      "--size-settings-action-height",
      "--size-settings-scoring-description",
      "--size-settings-mail-family",
      "--size-settings-mail-size",
      "--size-settings-mail-preview-width",
      "--size-settings-mail-preview-height",
      "--size-settings-illustration-width",
      "--size-settings-help-flag-width",
      "--size-settings-help-flag-height",
      "--size-settings-domain-illustration",
      "--size-settings-model-illustration",
      "--size-settings-feature-illustration",
      "--size-settings-sandbox-illustration",
      "--size-settings-code-illustration",
      "--size-settings-start-copy",
      "--size-settings-teamspace-card",
      "--size-settings-teamspace-icon",
      "--size-settings-migration-tile",
      "--size-settings-migration-gap",
      "--size-settings-support-date",
      "--size-settings-admin-tools-illustration",
      "--size-settings-copy-illustration",
      "--size-settings-circuit-illustration",
      "--size-settings-builder-illustration",
      "--size-settings-builder-copy",
      "--size-detail-handset-icon",
      "--size-detail-field-pencil-inset",
      "--size-detail-field-hover-height",
      "--size-merge-criteria-match",
      "--size-merge-criterion-field",
      "--size-merge-criterion-operator",
      "--size-merge-criterion-value",
      "--size-merge-criterion-number",
      "--size-mail-compose-width",
      "--size-mail-compose-small-width",
      "--size-mail-compose-small-height",
      "--size-mail-compose-small-inset",
      "--size-mail-compose-header-height",
      "--size-mail-compose-tab-width",
      "--size-mail-compose-control",
      "--size-mail-compose-control-gap",
      "--size-mail-compose-sender-height",
      "--size-mail-compose-sender-avatar",
      "--size-mail-compose-recipient-height",
      "--size-mail-compose-recipient-avatar",
      "--size-mail-compose-recipient-input",
      "--size-mail-compose-subject-height",
      "--size-mail-compose-toolbar-height",
      "--size-mail-compose-action-height",
      "--size-mail-compose-footer-height",
      "--size-mail-compose-dot",
      "--size-mail-compose-text",
      "--size-mail-compose-notice-text",
      "--size-popover-view-types-width",
      "--size-view-types-menu-icon",
      "--size-list-phone-icon",
      "--size-list-phone-icon-gap",
      "--size-button-split-padding-start",
      "--size-button-split-padding-end",
      "--size-popup-button-padding-inline",
      "--size-list-actions-item-padding-inline",
      "--size-settings-menu-item-padding-inline",
      "--size-settings-menu-icon-gap",
      "--size-settings-menu-notch",
      "--size-views-menu-entry-inset",
      "--size-views-menu-max-height",
      "--size-create-menu-right-icon",
      "--size-create-menu-divider-inset",
      "--size-switch-width",
      "--size-switch-height",
      "--size-form-switch-inset-top",
      "--size-record-delete-dialog-width",
      "--tracking-form-cancel-tr",
      "--leading-settings-body",
    ],
  },
] as const;

const MOTION_TOKENS = [
  "--duration-settings-nav",
  "--duration-list-filter-slide",
  "--duration-record-scroll",
  "--duration-record-scroll-button",
  "--duration-record-related-highlight",
  "--duration-record-related-highlight-fade",
  "--duration-record-related-empty",
  "--duration-card-controls",
  "--duration-rail-toggle",
  "--duration-rail-group",
  "--duration-shell-app-menu",
  "--duration-shell-control",
  "--duration-shell-create-enter",
  "--duration-shell-fade",
  "--duration-utility-slide",
  "--duration-recent-items-slide",
  "--duration-profile-slide",
  "--duration-profile-overlay",
  "--duration-shell-progress",
  "--delay-shell-progress",
  "--duration-dialog-slide",
  "--duration-side-panel-slide",
  "--duration-dialog-backdrop",
  "--duration-menu-open",
  "--duration-tooltip",
  "--ease-tooltip",
  "--duration-control-focus",
  "--duration-checkbox-tick",
  "--duration-switch-knob",
  "--duration-record-tab-slide",
  "--duration-skeleton-shimmer",
  "--duration-card-loader",
  "--duration-mail-compose-enter",
] as const;

const ALL_TOKENS = [
  ...COLOUR_GROUPS.flatMap((group) => group.tokens),
  ...TEXT_TOKENS,
  ...WEIGHT_TOKENS,
  ...FONT_TOKENS,
  ...RADIUS_TOKENS,
  ...SHADOW_TOKENS,
  ...SIZE_GROUPS.flatMap((group) => group.tokens),
  ...MOTION_TOKENS,
];

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold text-text-muted">{label}</h4>
      {children}
    </section>
  );
}

export default function TokensDemo() {
  const t = useUiTranslations();
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    const style = getComputedStyle(document.documentElement);
    setValues(
      Object.fromEntries(ALL_TOKENS.map((token) => [token, style.getPropertyValue(token).trim()])),
    );
  }, []);

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">Colours</h3>
        {COLOUR_GROUPS.map((group) => (
          <Group key={group.label} label={group.label}>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.tokens.map((token) => (
                <li key={token} className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    data-token={token}
                    style={{ backgroundColor: `var(${token})` }}
                    className="h-10 w-10 shrink-0 rounded-md border border-border"
                  />
                  <span className="min-w-0">
                    <code className="block truncate text-sm text-text">{token}</code>
                    <code className="block truncate text-xs text-text-muted">
                      {values[token] ?? "\u00a0"}
                    </code>
                  </span>
                </li>
              ))}
            </ul>
          </Group>
        ))}
      </section>

      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">Type scale</h3>
        <ul className="space-y-2">
          {TEXT_TOKENS.map((token) => (
            <li key={token} className="flex flex-wrap items-baseline gap-x-4">
              <span data-token={token} style={{ fontSize: `var(${token})` }} className="text-text">
                Deals closed this quarter
              </span>
              <code className="text-xs text-text-muted">
                {token} · {values[token] ?? ""}
              </code>
            </li>
          ))}
        </ul>
        <Group label="Weights">
          <ul className="space-y-2">
            {WEIGHT_TOKENS.map((token) => (
              <li key={token} className="flex flex-wrap items-baseline gap-x-4">
                <span
                  data-token={token}
                  style={{ fontWeight: `var(${token})` }}
                  className="text-md text-text"
                >
                  Sales pipeline
                </span>
                <code className="text-xs text-text-muted">
                  {token} · {values[token] ?? ""}
                </code>
              </li>
            ))}
          </ul>
        </Group>
        <Group label="Font stacks">
          <ul className="space-y-2">
            {FONT_TOKENS.map((token) => (
              <li key={token} className="space-y-1">
                <span
                  data-token={token}
                  style={{ fontFamily: `var(${token})` }}
                  className="block text-md text-text"
                >
                  Deals closed 0123456789
                </span>
                <code className="block truncate text-xs text-text-muted">
                  {token} · {values[token] ?? ""}
                </code>
              </li>
            ))}
          </ul>
        </Group>
      </section>

      <section className="space-y-4" aria-label="Type roles">
        <h3 className="text-xl font-semibold text-text">Type roles</h3>
        <ul className="space-y-2">
          {TYPE_ROLES.flatMap(({ role, labels, size, weight }) =>
            labels.map((label) => (
              <li key={`${role}-${label}`} className="flex flex-wrap items-baseline gap-x-4">
                <span
                  data-type-role={role}
                  style={{ fontSize: `var(${size})`, fontWeight: `var(${weight})` }}
                  className="inline-block text-text"
                >
                  {label}
                </span>
                <code className="text-xs text-text-muted">{role}</code>
              </li>
            )),
          )}
        </ul>
      </section>

      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">Corner radii</h3>
        <ul className="flex flex-wrap gap-6">
          {RADIUS_TOKENS.map((token) => (
            <li key={token} className="space-y-1">
              <span
                aria-hidden="true"
                data-token={token}
                style={{ borderRadius: `var(${token})` }}
                className="block h-16 w-16 border-2 border-primary bg-surface"
              />
              <code className="block text-xs text-text-muted">
                {token} · {values[token] ?? ""}
              </code>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">Shadows</h3>
        <ul className="flex flex-wrap gap-6">
          {SHADOW_TOKENS.map((token) => (
            <li key={token} className="space-y-1">
              <span
                aria-hidden="true"
                data-token={token}
                style={{ boxShadow: `var(${token})` }}
                className="block h-16 w-16 bg-surface"
              />
              <code className="block text-xs text-text-muted">
                {token} · {values[token] ?? ""}
              </code>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">Layout dimensions</h3>
        {SIZE_GROUPS.map((group) => (
          <Group key={group.label} label={group.label}>
            <ul className="space-y-2">
              {group.tokens.map((token) => (
                <li key={token} className="space-y-1">
                  <span
                    aria-hidden="true"
                    data-token={token}
                    style={{
                      width:
                        token === "--stroke-rail-icon"
                          ? `calc(var(${token}) * 1px)`
                          : `var(${token})`,
                    }}
                    className="block h-3 rounded-sm bg-primary"
                  />
                  <code className="block text-xs text-text-muted">
                    {token} · {values[token] ?? ""}
                  </code>
                </li>
              ))}
            </ul>
          </Group>
        ))}
      </section>
      <section className="space-y-4">
        <h3 className="text-xl font-semibold text-text">{t("display.page.motion")}</h3>
        <ul className="space-y-2">
          {MOTION_TOKENS.map((token) => (
            <li key={token} data-token={token}>
              <code className="text-xs text-text-muted">
                {token} · {values[token] ?? ""}
              </code>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
