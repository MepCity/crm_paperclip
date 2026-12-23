import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useCatalogText } from "@/lib/records/catalog-text";
import { LanguageProvider } from "./client-provider";
import { useRecordLabel } from "./record-labels";
import { useSettingsLabel } from "./settings-labels";
import { useShellLabel } from "./shell-labels";
import { useUtilityLabel } from "./utility-labels";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <LanguageProvider language="en">{children}</LanguageProvider>
);

describe("label hooks", () => {
  it.each([
    ["utility", useUtilityLabel],
    ["settings", useSettingsLabel],
    ["shell", useShellLabel],
    ["record", useRecordLabel],
    ["catalog", useCatalogText],
  ] as const)("keep the %s label function between renders", (_name, hook) => {
    const { result, rerender } = renderHook(() => hook(), { wrapper });
    const first = result.current;
    rerender();
    rerender();
    expect(result.current).toBe(first);
  });
});
