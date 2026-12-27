"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import {
  type PicklistGroup,
  PicklistMenu,
  type PicklistOption,
} from "@/components/ui/picklist-menu";
import { StageThumb } from "./stage-thumb";
import { useStepTrack } from "./use-step-track";
import "@/components/parts.css";

const DOUBLE_CLICK_MS = 500;

export interface StatusRibbonProps {
  stages: readonly PicklistOption[];
  value: string | null;
  terminalGroups: readonly PicklistGroup[];
  onSelect: (value: string | null) => void;
  labels: {
    ribbon: string;
    stageMenu: string;
    terminalMenu: string;
    search: string;
    searchPlaceholder: string;
    empty: string;
    scrollPrevious: string;
    scrollNext: string;
  };
  defaultOpenMenu?: "stage" | "terminal";
  isDisabled?: boolean;
}

export function StatusRibbon({
  stages,
  value,
  terminalGroups,
  onSelect,
  labels,
  defaultOpenMenu,
  isDisabled = false,
}: StatusRibbonProps) {
  const { viewport, track, overflow, scroll, move, onScroll } = useStepTrack(value);
  const terminal = new Set(
    terminalGroups.flatMap((group) => group.options.map((option) => option.value)),
  );
  const [settling, setSettling] = useState(false);
  const refocus = useRef(false);
  /** One click saves the step; the second click of a double click must not open its menu. */
  function pressStep(next: string | null) {
    refocus.current = true;
    setSettling(true);
    onSelect(next);
  }
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), DOUBLE_CLICK_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  // The pressed button is gone or was disabled while saving: keep the keyboard in the ribbon.
  useEffect(() => {
    if (isDisabled || !refocus.current) return;
    refocus.current = settling;
    if (document.activeElement && document.activeElement !== document.body) return;
    track.current
      ?.querySelector<HTMLElement>('[aria-current="step"] button')
      ?.focus({ preventScroll: true });
  });
  const menuProps = {
    value,
    onSelect,
    searchLabel: labels.search,
    searchPlaceholder: labels.searchPlaceholder,
    emptyLabel: labels.empty,
  };
  return (
    <section
      aria-label={labels.ribbon}
      className="status-ribbon"
      data-status-ribbon
      data-disabled={isDisabled ? "" : undefined}
      aria-busy={isDisabled || undefined}
    >
      <div className="status-ribbon-lane">
        {overflow && (
          <Button
            variant="ghost"
            className="status-scroll status-scroll-previous"
            aria-label={labels.scrollPrevious}
            isDisabled={isDisabled || scroll.start}
            onPress={() => move(-1)}
          >
            <Icons.chevronLeft aria-hidden />
          </Button>
        )}
        <div ref={viewport} className="status-viewport" onScroll={onScroll}>
          <ol ref={track} className="status-track">
            {stages
              .filter((stage) => stage.value !== null)
              .map((stage) => (
                <li
                  key={stage.value}
                  className="status-stage"
                  aria-current={stage.value === value ? "step" : undefined}
                >
                  <span className="status-chevron" aria-hidden />
                  {stage.value === value ? (
                    <PicklistMenu
                      {...menuProps}
                      label={labels.stageMenu}
                      appearance="stage"
                      options={stages}
                      defaultOpen={defaultOpenMenu === "stage"}
                      isDisabled={isDisabled || settling}
                      trigger={
                        <Button
                          variant="ghost"
                          className="status-current"
                          aria-label={labels.stageMenu}
                          isDisabled={isDisabled}
                        >
                          {terminal.has(stage.value) && (
                            <StageThumb kind="lost" className="status-stage-thumb" />
                          )}
                          {stage.label}
                          <Icons.filterChevronDown aria-hidden className="status-caret" />
                        </Button>
                      }
                    />
                  ) : (
                    <Button
                      variant="ghost"
                      className="status-label"
                      isDisabled={isDisabled}
                      onPress={() => pressStep(stage.value)}
                    >
                      {terminal.has(stage.value) && (
                        <StageThumb kind="lost" className="status-stage-thumb" />
                      )}
                      {stage.label}
                    </Button>
                  )}
                </li>
              ))}
          </ol>
        </div>
        {overflow && (
          <Button
            variant="ghost"
            className="status-scroll status-scroll-next"
            aria-label={labels.scrollNext}
            isDisabled={isDisabled || scroll.end}
            onPress={() => move(1)}
          >
            <Icons.chevronRight aria-hidden />
          </Button>
        )}
      </div>
      <PicklistMenu
        {...menuProps}
        label={labels.terminalMenu}
        appearance="terminal"
        groups={terminalGroups}
        defaultOpen={defaultOpenMenu === "terminal"}
        isDisabled={isDisabled}
        trigger={
          <Button
            variant="ghost"
            className="status-terminal"
            aria-label={labels.terminalMenu}
            isDisabled={isDisabled}
          >
            <StageThumb kind="lost" className="status-terminal-thumb" />
            <Icons.filterChevronDown aria-hidden className="status-terminal-caret" />
          </Button>
        }
      />
    </section>
  );
}
