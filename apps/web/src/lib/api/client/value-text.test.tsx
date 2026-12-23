import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { taskField } from "@/modules/tasks/test-metadata";
import { useValueText } from "./value-text";

const state = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./hooks", () => ({ useModuleProjection: () => ({ data: state.data }) }));
afterEach(cleanup);

const read = () =>
  renderHook(() => useValueText("Tasks"), {
    wrapper: ({ children }) => <LanguageProvider language="tr">{children}</LanguageProvider>,
  }).result.current;

it("names a stored value, keeps a changed name and says nothing about what it does not know", () => {
  state.data = undefined;
  expect(read()("Status", "Completed")).toBe("Completed");
  const options = [
    { storedValue: "Completed", displayValue: "Completed" },
    { storedValue: "Deferred", displayValue: "Parked" },
  ];
  state.data = { fields: [{ ...taskField("Status"), picklist: options }] };
  const text = read();
  expect(text("Status", "Completed")).toBe("Tamamlandı");
  expect(text("Status", "Deferred")).toBe("Parked");
  expect(text("Status", "Unknown")).toBe("Unknown");
  expect(text("Status", null)).toBe("");
});
