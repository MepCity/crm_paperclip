"use client";

import "@/components/parts.css";

import type { Ref } from "react";
import { useCallback, useRef } from "react";
import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  composeRenderProps,
  type TabListProps,
  type TabPanelProps,
  type TabProps,
  type TabsProps,
} from "react-aria-components";
import { laterModuleProps, type ModuleKey, useLaterModule } from "./later-module";

const tabListClass = "flex border-b border-border";

const tabClass =
  "px-4 py-2 text-sm font-semibold text-text-muted outline-none border-b-2 border-border " +
  "data-hovered:text-text data-selected:border-primary data-selected:text-primary " +
  "data-focus-visible:ring-2 data-focus-visible:ring-focus-ring data-disabled:opacity-50";

const tabPanelClass = "pt-4 text-text outline-none";

export function Tabs({ className, ...props }: TabsProps) {
  return (
    <AriaTabs
      {...props}
      orientation="horizontal"
      className={composeRenderProps(className, (extra) => `flex flex-col ${extra ?? ""}`)}
    />
  );
}

function isTabDisabled(tab?: HTMLElement) {
  if (!tab) return true;
  return (
    tab.hasAttribute("data-disabled") ||
    (tab.getAttribute("aria-disabled") === "true" && !tab.hasAttribute("data-later-module")) ||
    tab.hasAttribute("disabled")
  );
}

function observeRecordTabPill(list: HTMLDivElement) {
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let selected: HTMLElement | null = null;
  let lastLeft: number | undefined;
  let lastWidth: number | undefined;

  function motionEnabled() {
    return !reducedMotion?.matches && document.documentElement.dataset.motion !== "minimum";
  }

  function update() {
    const next = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!next) {
      selected = null;
      list.removeAttribute("data-pill-sliding");
      return;
    }
    const bounds = next.getBoundingClientRect();
    const left = bounds.left - list.getBoundingClientRect().left - list.clientLeft;
    const width = bounds.width;
    if (
      selected &&
      selected !== next &&
      (left !== lastLeft || width !== lastWidth) &&
      motionEnabled()
    ) {
      list.setAttribute("data-pill-sliding", "");
    }
    selected = next;
    lastLeft = left;
    lastWidth = width;
    list.style.setProperty("--record-tab-pill-left", `${left}px`);
    list.style.setProperty("--record-tab-pill-width", `${width}px`);
  }

  function finish(event: TransitionEvent) {
    if (
      event.target === list &&
      event.pseudoElement === "::before" &&
      (event.type === "transitionend" || !motionEnabled())
    ) {
      list.removeAttribute("data-pill-sliding");
    }
  }

  update();
  const selection = new MutationObserver(update);
  selection.observe(list, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-selected"],
  });
  const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
  size?.observe(list);
  list.addEventListener("transitionend", finish);
  list.addEventListener("transitioncancel", finish);

  return () => {
    selection.disconnect();
    size?.disconnect();
    list.removeEventListener("transitionend", finish);
    list.removeEventListener("transitioncancel", finish);
    list.removeAttribute("data-pill-sliding");
  };
}

export function TabList<T extends object>({
  className,
  appearance = "default",
  ref: forwardedRef,
  ...props
}: TabListProps<T> & {
  appearance?: "default" | "record";
  ref?: Ref<HTMLDivElement>;
}) {
  const cleanupRef = useRef<(() => void) | null>(null);

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }

      if (node) {
        const handleKeyDownCapture = (e: KeyboardEvent) => {
          if (
            e.key !== "ArrowRight" &&
            e.key !== "ArrowLeft" &&
            e.key !== "Home" &&
            e.key !== "End"
          ) {
            return;
          }

          const tabs = Array.from(node.querySelectorAll<HTMLElement>('[role="tab"]'));
          if (tabs.length === 0) return;

          const currentTab = tabs.find(
            (tab) => tab === document.activeElement || tab.contains(document.activeElement),
          );
          if (!currentTab) return;

          const currentIndex = tabs.indexOf(currentTab);
          const isRtl = node.closest('[dir="rtl"]') !== null || document.dir === "rtl";
          let targetIndex = -1;

          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            const isForward = isRtl ? e.key === "ArrowLeft" : e.key === "ArrowRight";
            const step = isForward ? 1 : -1;
            const len = tabs.length;
            for (let i = 1; i <= len; i++) {
              const candidate = (currentIndex + step * i + len * len) % len;
              if (!isTabDisabled(tabs[candidate])) {
                targetIndex = candidate;
                break;
              }
            }
          } else if (e.key === "Home") {
            for (let i = 0; i < tabs.length; i++) {
              if (!isTabDisabled(tabs[i])) {
                targetIndex = i;
                break;
              }
            }
          } else if (e.key === "End") {
            for (let i = tabs.length - 1; i >= 0; i--) {
              if (!isTabDisabled(tabs[i])) {
                targetIndex = i;
                break;
              }
            }
          }

          if (targetIndex === -1) return;

          const targetTab = tabs[targetIndex];
          if (targetTab?.hasAttribute("data-later-module")) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            if (targetIndex !== currentIndex) {
              targetTab.focus();
            }
          }
        };

        node.addEventListener("keydown", handleKeyDownCapture, { capture: true });
        const stopPill = appearance === "record" ? observeRecordTabPill(node) : undefined;
        cleanupRef.current = () => {
          stopPill?.();
          node.removeEventListener("keydown", handleKeyDownCapture, { capture: true });
        };
      }

      if (forwardedRef) {
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (typeof forwardedRef === "object" && "current" in forwardedRef) {
          (forwardedRef as { current: HTMLDivElement | null }).current = node;
        }
      }
    },
    [appearance, forwardedRef],
  );

  return (
    <AriaTabList
      {...props}
      ref={setRef}
      className={composeRenderProps(
        className,
        (extra) =>
          `${appearance === "record" ? "crm-record-tab-list relative isolate flex shrink-0 items-center min-w-(--size-record-tab-width) w-max h-(--size-record-tab-height) p-(--size-record-tab-inset) rounded-full border border-panel-border bg-surface" : tabListClass} ${extra ?? ""}`,
      )}
    />
  );
}

export function Tab({
  className,
  appearance = "default",
  laterModule,
  ref: forwardedRef,
  ...props
}: TabProps & {
  appearance?: "default" | "record";
  laterModule?: ModuleKey;
  ref?: Ref<HTMLElement>;
}) {
  const laterRef = useLaterModule(laterModule, forwardedRef);

  return (
    <AriaTab
      {...props}
      {...(laterModule ? laterModuleProps(laterModule) : {})}
      ref={laterRef}
      className={composeRenderProps(
        className,
        (extra) =>
          `${appearance === "record" ? "flex flex-1 whitespace-nowrap px-2 items-center justify-center h-(--size-record-tab-slice-height) text-lg font-normal text-text rounded-full border border-transparent outline-none data-selected:flex-none data-selected:w-(--size-record-tab-slice-width) data-selected:bg-(--color-record-tab-selected) data-selected:border-(--color-record-tab-border) data-selected:text-text-strong data-selected:font-semibold data-focus-visible:ring-2 data-focus-visible:ring-focus-ring" : tabClass} ${extra ?? ""}`,
      )}
    />
  );
}

export function TabPanel({
  className,
  appearance = "default",
  ...props
}: TabPanelProps & { appearance?: "default" | "record" }) {
  return (
    <AriaTabPanel
      {...props}
      className={composeRenderProps(
        className,
        (extra) =>
          `${appearance === "record" ? "text-text outline-none" : tabPanelClass} ${extra ?? ""}`,
      )}
    />
  );
}
