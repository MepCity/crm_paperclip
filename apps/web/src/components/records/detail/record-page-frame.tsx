"use client";

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { Link } from "@/components/ui/link";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  highlightRelatedHeading,
  observeRelatedEmptyStates,
  scrollRecord,
} from "./record-page-motion";
import { RecordRailToggle } from "./record-rail-toggle";
import { useRelatedCountText } from "./related-counts";
import "@/components/parts.css";

export interface RelatedListEntry {
  id: string;
  /** What its card counts under, where two lists can share an id. */
  countKey?: string;
  label: string;
  targetId: string;
  tabId?: string;
  moduleKey?: ModuleKey | "M2";
  laterModule?: ModuleKey;
  railAction?: {
    id: string;
    label: string;
    moduleKey?: ModuleKey | "M2";
    laterModule?: ModuleKey;
    onAction?: () => void;
  };
}
export interface RecordPageTab {
  id: string;
  label: string;
  content: ReactNode;
}
export interface RecordPageFrameProps {
  header: ReactNode;
  relatedListLabel: string;
  relatedEntries?: readonly RelatedListEntry[];
  selectedRelatedId?: string;
  onRelatedSelectionChange?: (id: string) => void;
  tabsLabel: string;
  tabs: readonly RecordPageTab[];
  selectedTabId: string;
  onTabChange: (id: string) => void;
  relatedRailVisible?: boolean;
  onRailVisibleChange?: (visible: boolean) => void;
  railControl?: ReactNode;
  /** AD-35 / D-35: right end of the tab row, on the same line as the tabs. */
  tabRowEnd?: ReactNode;
  scrollTopLabel: string;
  relatedRailHeaderAction?: ReactNode;
  relatedRailFooter?: ReactNode;
  /** Activities variant: white panel to the right of the tabs (300 px). */
  sidePanel?: ReactNode;
}

export function getActiveRelatedEntryId(
  scroller: HTMLElement,
  entries: readonly RelatedListEntry[],
  currentSelectedId?: string,
): string | undefined {
  if (entries.length === 0) return undefined;

  const scrollerRect = scroller.getBoundingClientRect();
  const hasRealGeometry = scrollerRect.height > 0;
  const OFFSET = 36;

  const idMap = new Map<string, HTMLElement>();
  for (const node of scroller.querySelectorAll<HTMLElement>("[id]")) {
    if (node.id) idMap.set(node.id, node);
  }

  const items: Array<{ id: string; top: number; bottom: number }> = [];

  for (const entry of entries) {
    const target = idMap.get(entry.targetId);
    if (!target) continue;

    if (hasRealGeometry) {
      const rect = target.getBoundingClientRect();
      items.push({
        id: entry.id,
        top: rect.top - scrollerRect.top,
        bottom: rect.bottom - scrollerRect.top,
      });
    } else {
      const top = target.offsetTop - scroller.scrollTop;
      const height = target.offsetHeight || 100;
      items.push({
        id: entry.id,
        top,
        bottom: top + height,
      });
    }
  }

  const firstItem = items[0];
  if (!firstItem) return currentSelectedId ?? entries[0]?.id;

  const scrollerHeight = hasRealGeometry ? scrollerRect.height : scroller.clientHeight;
  const atBottom =
    scroller.scrollTop > 0 &&
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24;

  if (atBottom) {
    if (currentSelectedId) {
      const currentItem = items.find((item) => item.id === currentSelectedId);
      if (currentItem && currentItem.top < scrollerHeight && currentItem.bottom > 0) {
        return currentSelectedId;
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item && item.top < scrollerHeight && item.bottom > 0) {
        return item.id;
      }
    }
  }

  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && item.top <= OFFSET && item.bottom > 0) {
      return item.id;
    }
  }

  if (firstItem.top > OFFSET) {
    return firstItem.id;
  }

  let closestId = firstItem.id;
  let minDiff = Infinity;
  for (const item of items) {
    const diff = Math.abs(item.top - OFFSET);
    if (diff < minDiff) {
      minDiff = diff;
      closestId = item.id;
    }
  }
  return closestId;
}

export function RecordPageFrame({
  header,
  relatedListLabel,
  relatedEntries = [],
  selectedRelatedId,
  onRelatedSelectionChange,
  tabsLabel,
  tabs,
  selectedTabId,
  onTabChange,
  relatedRailVisible = true,
  onRailVisibleChange,
  railControl,
  tabRowEnd,
  scrollTopLabel,
  relatedRailHeaderAction,
  relatedRailFooter,
  sidePanel,
}: RecordPageFrameProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTopRef = useRef<HTMLButtonElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const mobileToggleRef = useRef<HTMLDivElement>(null);
  const pendingTargetRef = useRef<RelatedListEntry | null>(null);
  const programmaticScroll = useRef<"moving" | number | undefined>(undefined);
  const cancelScroll = useRef<(() => void) | undefined>(undefined);
  const clearHighlight = useRef<(() => void) | undefined>(undefined);
  const [scrolled, setScrolled] = useState(false);
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [uncontrolledSelectedId, setUncontrolledSelectedId] = useState<string>();
  const activeSelectedId =
    selectedRelatedId !== undefined ? selectedRelatedId : uncontrolledSelectedId;

  const closeMobileRail = useCallback(() => {
    setMobileRailOpen(false);
    mobileToggleRef.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (mobileRailOpen) railRef.current?.focus({ preventScroll: true });
  }, [mobileRailOpen]);

  useEffect(() => {
    if (!mobileRailOpen) return;
    const wide = window.matchMedia?.("(min-width: 48rem)");
    const closeOnWide = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileRailOpen(false);
    };
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const active = document.activeElement;
      if (!railRef.current?.contains(active) && !mobileToggleRef.current?.contains(active)) return;
      event.preventDefault();
      closeMobileRail();
    }
    wide?.addEventListener?.("change", closeOnWide);
    window.addEventListener("keydown", handleEscape);
    return () => {
      wide?.removeEventListener?.("change", closeOnWide);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [mobileRailOpen, closeMobileRail]);

  const scrollToEntry = useCallback(
    (entry: RelatedListEntry) => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      // Find only within this frame; data targets never become a CSS selector.
      const target = Array.from(scroller.querySelectorAll<HTMLElement>("[id]")).find(
        (node) => node.id === entry.targetId,
      );
      if (!target) return;

      cancelScroll.current?.();
      clearHighlight.current?.();
      programmaticScroll.current = "moving";
      const topOf = () => {
        const view = scroller.getBoundingClientRect();
        return view.height
          ? scroller.scrollTop + target.getBoundingClientRect().top - view.top
          : target.offsetTop;
      };
      cancelScroll.current = scrollRecord(scroller, topOf, (arrival) => {
        programmaticScroll.current = scroller.scrollTop;
        if (arrival) clearHighlight.current = highlightRelatedHeading(target);
      });
      setUncontrolledSelectedId(entry.id);
      onRelatedSelectionChange?.(entry.id);
    },
    [onRelatedSelectionChange],
  );

  // A cross-tab jump waits only for the destination panel to exist.
  useEffect(() => {
    const pending = pendingTargetRef.current;
    if (!pending) return;

    const targetTabId = pending.tabId ?? tabs[0]?.id;
    if (selectedTabId !== targetTabId) return;

    pendingTargetRef.current = null;
    scrollToEntry(pending);
  }, [selectedTabId, scrollToEntry, tabs]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const interruptScroll = () => {
      cancelScroll.current?.();
      programmaticScroll.current = undefined;
    };
    const inputEvents = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const event of inputEvents)
      scroller.addEventListener(event, interruptScroll, { passive: true });
    const stopObserving = observeRelatedEmptyStates(scroller);
    return () => {
      for (const event of inputEvents) scroller.removeEventListener(event, interruptScroll);
      interruptScroll();
      clearHighlight.current?.();
      stopObserving?.();
    };
  }, []);

  // Reserve the measured gap above a visible footer even when its rows wrap.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const button = scrollTopRef.current;
    if (!scroller || !button || !scrolled) return;
    const frame = scroller.closest("[data-record-frame]");
    const footer = scroller.querySelector("[data-record-footer]");
    if (!frame || !footer) return;
    const place = () => {
      const frameBox = frame.getBoundingClientRect();
      const footerBox = footer.getBoundingClientRect();
      const style = getComputedStyle(button);
      const gap = Number.parseFloat(style.getPropertyValue("--size-record-scroll-footer-gap"));
      const baseline = Number.parseFloat(style.getPropertyValue("--size-record-scroll-bottom"));
      const bottom = Math.max(baseline, frameBox.bottom - footerBox.top + gap);
      button.style.bottom = `${bottom}px`;
    };
    place();
    scroller.addEventListener("scroll", place, { passive: true });
    const observer = new ResizeObserver(place);
    observer.observe(scroller);
    observer.observe(footer);
    const panel = footer.closest("[role=tabpanel]");
    if (panel) observer.observe(panel);
    return () => {
      scroller.removeEventListener("scroll", place);
      observer.disconnect();
    };
  }, [scrolled]);

  function handleScroll(event: React.UIEvent<HTMLDivElement>) {
    const scroller = event.currentTarget;
    setScrolled(scroller.scrollTop > 0 && scroller.scrollTop >= scroller.clientHeight);
    // The final scroll event can arrive after the animation callback.
    if (
      programmaticScroll.current === "moving" ||
      programmaticScroll.current === scroller.scrollTop
    )
      return;
    programmaticScroll.current = undefined;
    if (scroller.scrollTop > 0 && relatedEntries.length > 0) {
      const activeId = getActiveRelatedEntryId(scroller, relatedEntries, activeSelectedId);
      if (activeId && activeId !== activeSelectedId) {
        setUncontrolledSelectedId(activeId);
        onRelatedSelectionChange?.(activeId);
      }
    }
  }

  function selectRelated(entry: RelatedListEntry) {
    const targetTabId = entry.tabId ?? tabs[0]?.id;
    if (!targetTabId || !tabs.some((tab) => tab.id === targetTabId)) {
      return;
    }

    if (mobileRailOpen) closeMobileRail();
    if (targetTabId !== selectedTabId) {
      pendingTargetRef.current = entry;
      onTabChange(targetTabId);
      return;
    }

    scrollToEntry(entry);
  }
  // Three columns do not fit a narrow window: the record then keeps the room of the rail. On a
  // phone the side panel goes under the record.
  const narrowHidden = sidePanel ? "@max-[900px]:hidden" : "";
  return (
    <section
      data-record-frame
      className={`relative flex h-full min-h-0 flex-col overflow-hidden ${sidePanel ? "@container" : ""}`}
    >
      {header}
      <div
        data-record-body
        className={`flex flex-1 min-h-0 ${sidePanel ? "@max-[600px]:flex-col" : ""}`}
      >
        {relatedRailVisible || mobileRailOpen ? (
          <nav
            ref={railRef}
            id="record-related-rail"
            aria-label={relatedListLabel}
            data-record-rail
            data-desktop-hidden={!relatedRailVisible || undefined}
            data-mobile-open={mobileRailOpen || undefined}
            tabIndex={mobileRailOpen ? -1 : undefined}
            className={`shrink-0 w-(--size-record-rail-width) overflow-y-auto bg-surface px-3 group/rail ${narrowHidden}`}
          >
            <div className="flex items-center justify-between h-(--size-record-rail-heading-height) pl-(--size-record-rail-text-inset) pr-1">
              <h2 className="text-lg font-bold text-text-strong">{relatedListLabel}</h2>
              {relatedRailHeaderAction ? (
                <div className="opacity-0 pointer-events-none group-hover/rail:opacity-100 group-hover/rail:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto pointer-coarse:opacity-100 pointer-coarse:pointer-events-auto">
                  {relatedRailHeaderAction}
                </div>
              ) : null}
            </div>
            <div className="flex flex-col gap-(--size-rail-nested-row-gap)">
              {relatedEntries.map((entry) => (
                <RailEntry
                  key={entry.countKey ?? entry.id}
                  entry={entry}
                  isSelected={activeSelectedId === entry.id}
                  onSelect={selectRelated}
                />
              ))}
              {relatedRailFooter}
            </div>
          </nav>
        ) : null}
        <Tabs
          selectedKey={selectedTabId}
          onSelectionChange={(id) => {
            pendingTargetRef.current = null;
            cancelScroll.current?.();
            clearHighlight.current?.();
            programmaticScroll.current = undefined;
            onTabChange(String(id));
            if (scrollRef.current) scrollRef.current.scrollTop = 0;
            setScrolled(false);
          }}
          className="flex-1 min-w-0 min-h-0 bg-bg"
        >
          <div
            data-record-tab-row
            className="flex shrink-0 flex-wrap items-start gap-x-3 min-h-(--size-record-tab-row-height) px-3 pt-(--size-record-tab-top)"
          >
            {railControl || onRailVisibleChange ? (
              <div
                data-record-rail-control
                className={`shrink-0 size-(--size-record-toggle-slot) ${narrowHidden}`}
              >
                {railControl ??
                  (onRailVisibleChange && (
                    <RecordRailToggle
                      railVisible={relatedRailVisible}
                      onRailVisibleChange={onRailVisibleChange}
                    />
                  ))}
              </div>
            ) : null}
            {onRailVisibleChange ? (
              <div data-record-mobile-rail-control ref={mobileToggleRef}>
                <RecordRailToggle
                  railVisible={mobileRailOpen}
                  onRailVisibleChange={(open) => {
                    if (open) setMobileRailOpen(true);
                    else closeMobileRail();
                  }}
                />
              </div>
            ) : null}
            <TabList aria-label={tabsLabel} appearance="record">
              {tabs.map((tab) => (
                <Tab key={tab.id} id={tab.id} appearance="record">
                  {tab.label}
                </Tab>
              ))}
            </TabList>
            {tabRowEnd ? (
              <div
                data-record-tab-end
                className="ml-auto flex h-(--size-record-tab-height) shrink-0 items-center"
              >
                {tabRowEnd}
              </div>
            ) : null}
          </div>
          <div
            ref={scrollRef}
            data-record-scroller
            tabIndex={-1}
            onScroll={handleScroll}
            className="flex-1 min-h-0 overflow-y-auto px-3 pb-3"
          >
            {tabs.map((tab) => (
              <TabPanel
                key={tab.id}
                id={tab.id}
                appearance="record"
                className="flex flex-col gap-3"
              >
                {tab.content}
              </TabPanel>
            ))}
          </div>
        </Tabs>
        {sidePanel ? (
          <div
            data-record-side-panel
            className="w-(--size-record-side-panel-width) shrink-0 overflow-y-auto bg-surface @max-[600px]:max-h-2/5 @max-[600px]:w-full"
          >
            {sidePanel}
          </div>
        ) : null}
      </div>
      {scrolled && (
        <Button
          variant="icon"
          size="compact"
          ref={scrollTopRef}
          aria-label={scrollTopLabel}
          onPress={() => {
            const scroller = scrollRef.current;
            if (!scroller) return;
            cancelScroll.current?.();
            clearHighlight.current?.();
            programmaticScroll.current = "moving";
            scroller.focus({ preventScroll: true });
            cancelScroll.current = scrollRecord(
              scroller,
              () => 0,
              () => {
                programmaticScroll.current = scroller.scrollTop;
              },
            );
            const first = relatedEntries[0];
            if (first) {
              setUncontrolledSelectedId(first.id);
              onRelatedSelectionChange?.(first.id);
            }
          }}
          className="record-scroll-top absolute right-(--size-record-scroll-right) bottom-(--size-record-scroll-bottom) size-(--size-record-scroll-top) rounded-full! border border-panel-border bg-surface! shadow-md"
        >
          <Icons.chevronUp aria-hidden className="h-4 w-4" />
        </Button>
      )}
    </section>
  );
}

/** A list in the rail, with the number of its records right after the name. */
function RailEntry({
  entry,
  isSelected,
  onSelect,
}: {
  entry: RelatedListEntry;
  isSelected: boolean;
  onSelect: (entry: RelatedListEntry) => void;
}) {
  const recordLabel = useRecordLabel();
  const t = useUiTranslations();
  const count = useRelatedCountText(entry.countKey ?? entry.id);
  const { railAction } = entry;
  return (
    <div
      data-record-rail-entry
      className={`group/row relative flex items-center h-(--size-menu-item-height) rounded-(--radius-md) ${
        isSelected ? "bg-(--color-surface-active)" : ""
      }`}
    >
      {/* The link covers the row, so that the count can stand beside its name. */}
      <Link
        href={`#${entry.targetId}`}
        variant="body"
        aria-current={isSelected ? "page" : undefined}
        laterModule={entry.laterModule}
        onPress={() => onSelect(entry)}
        onClick={(event) => event.preventDefault()}
        className={`flex min-w-0 items-center self-stretch text-md font-normal text-text after:absolute after:inset-0 after:content-[''] ps-(--size-record-rail-text-inset) ${
          count === null ? "flex-1 pe-(--size-record-rail-text-inset)" : ""
        }`}
      >
        <span className="truncate" title={entry.label}>
          {entry.label}
        </span>
      </Link>
      {count === null ? null : (
        <span
          data-rail-count
          dir="ltr"
          className="ms-2 me-(--size-record-rail-text-inset) inline-flex min-w-(--size-record-rail-count) shrink-0 justify-center rounded-[7px] bg-(--color-record-rail-count) px-[5px] py-0.5 text-(length:--text-record-rail-count)/[15px] font-semibold text-text"
        >
          {count}
        </span>
      )}
      {railAction && (
        <Button
          variant="icon"
          size="compact"
          aria-label={
            railAction.label === english.common.actions.add ||
            railAction.label === t("common.actions.add")
              ? t("recordUi.detail.addRelatedEntry", { list: entry.label })
              : recordLabel(railAction.label)
          }
          laterModule={railAction.laterModule}
          onPress={railAction.onAction}
          className={`relative z-1 ms-auto me-(--size-record-rail-text-inset) shrink-0 size-5 text-text-muted hover:text-text ${
            isSelected
              ? ""
              : "opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto group-focus-within/row:opacity-100 group-focus-within/row:pointer-events-auto"
          }`}
        >
          <Icons.plus aria-hidden className="size-3.5" />
        </Button>
      )}
    </div>
  );
}
