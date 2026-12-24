"use client";

import { useEffect, useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Landmark, LandmarkColor } from "@/lib/display/model";
import { useDisplay } from "./display-provider";

/** Dark enough for white letters, and seen on a light and on a dark page. */
export const LANDMARK_HEX: Readonly<Record<LandmarkColor, string>> = {
  blue: "#3b5bdb",
  green: "#2b7a3e",
  orange: "#b8500a",
  purple: "#8a43c9",
  red: "#c92a2a",
  teal: "#0b7285",
  gray: "#5c677d",
};
export const STANDARD_LANDMARK_COLORS: Readonly<Record<Landmark, LandmarkColor>> = {
  banner: "blue",
  navigation: "green",
  main: "purple",
  complementary: "teal",
  search: "orange",
  form: "red",
  contentinfo: "gray",
};

const SELECTORS: readonly (readonly [Landmark, string])[] = [
  ["banner", "header,[role=banner]"],
  ["navigation", "nav,[role=navigation]"],
  ["main", "main,[role=main]"],
  ["complementary", "aside,[role=complementary]"],
  ["search", "search,[role=search]"],
  ["form", "form[aria-label],form[aria-labelledby],[role=form]"],
  ["contentinfo", "footer,[role=contentinfo]"],
];

export type FoundLandmark = { role: Landmark; name: string; element: HTMLElement };

/** The named parts of the page a screen reader can jump to, in reading order. */
export function findLandmarks(root: ParentNode = document): FoundLandmark[] {
  const found = SELECTORS.flatMap(([role, selector]) =>
    [...root.querySelectorAll<HTMLElement>(selector)].flatMap((element) => {
      // A header or footer inside a part of the page describes that part only.
      const own =
        element.hasAttribute("role") ||
        !["banner", "contentinfo"].includes(role) ||
        !element.parentElement?.closest("main,article,aside,nav,section");
      if (!own || !element.getClientRects().length) return [];
      const label = element
        .getAttribute("aria-labelledby")
        ?.split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
      return [{ role, name: element.getAttribute("aria-label") ?? label ?? "", element }];
    }),
  );
  return found.sort((a, b) =>
    a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}

type Frame = FoundLandmark & { box: DOMRect };

/** A coloured frame with its name around each part of the page. */
export function LandmarkFrames() {
  const t = useUiTranslations();
  const { settings } = useDisplay();
  const [frames, setFrames] = useState<Frame[]>([]);
  useEffect(() => {
    const measure = () => {
      const next = findLandmarks().map((one) => ({
        ...one,
        box: one.element.getBoundingClientRect(),
      }));
      const text = (all: Frame[]) =>
        all.map(({ role, name, box }) => [role, name, box.x, box.y, box.width, box.height]).join();
      setFrames((shown) => (text(shown) === text(next) ? shown : next));
    };
    measure();
    // Pages load, scroll and open panels by themselves; twice a second is enough to follow them.
    const timer = setInterval(measure, 500);
    window.addEventListener("resize", measure);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", measure);
    };
  }, []);
  return (
    <div aria-hidden data-landmark-frames className="pointer-events-none fixed inset-0 z-[45]">
      {frames.map(({ role, name, box }, index) => {
        const color = LANDMARK_HEX[settings.landmarkColors[role] ?? STANDARD_LANDMARK_COLORS[role]];
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the frames have no identity of their own.
            key={index}
            data-landmark={role}
            className="absolute"
            style={{
              left: box.x,
              top: box.y,
              width: box.width,
              height: box.height,
              boxShadow: `inset 0 0 0 2px ${color}`,
            }}
          >
            <span
              className="absolute right-0 top-0 max-w-full truncate rounded-bl px-1.5 text-xs text-white"
              style={{ background: color }}
            >
              {t(`display.landmark.${role}`)}
              {name ? `: ${name}` : ""}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The list of the parts, to move the keyboard to one of them. */
export function LandmarkMenu({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useUiTranslations();
  const { settings } = useDisplay();
  // Read before the window opens: afterwards the page behind it is hidden from assistive tools.
  const [parts, setParts] = useState<FoundLandmark[]>([]);
  useEffect(() => {
    if (isOpen)
      setParts(findLandmarks().filter(({ element }) => !element.closest("[data-landmark-menu]")));
  }, [isOpen]);
  const go = (element: HTMLElement) => {
    onOpenChange(false);
    // The window gives the focus back to where it was; the choice comes after that.
    setTimeout(() => {
      if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
      element.focus();
    }, 50);
  };
  return (
    <ModalOverlay
      isDismissable
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal className="w-full max-w-sm rounded-lg border border-border bg-surface p-4 shadow-lg">
        <Dialog className="outline-none" data-landmark-menu>
          <Heading slot="title" className="mb-2 text-lg font-semibold text-text">
            {t("display.landmarkMenu")}
          </Heading>
          <ul className="flex max-h-[60vh] flex-col gap-1 overflow-auto">
            {parts.map(({ role, name, element }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the list does not change while open.
              <li key={index}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-md text-text hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
                  onClick={() => go(element)}
                >
                  <span
                    aria-hidden
                    className="size-3 shrink-0 rounded-sm"
                    style={{
                      background:
                        LANDMARK_HEX[
                          settings.landmarkColors[role] ?? STANDARD_LANDMARK_COLORS[role]
                        ],
                    }}
                  />
                  {t(`display.landmark.${role}`)}
                  {name ? <span className="truncate text-text-muted">{name}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
