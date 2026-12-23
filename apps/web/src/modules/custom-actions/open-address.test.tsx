import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import { openAddress } from "./open-address";

vi.mock("@/components/ui/toast", () => ({ toast: vi.fn() }));

const texts = { failed: "failed", blocked: "blocked", reason: () => null };
const tab = { opener: {} as unknown, close: vi.fn(), location: { replace: vi.fn() } };

beforeEach(() => {
  tab.opener = {};
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("opens the tab before asking and cuts it off from this page", async () => {
  let answer: (address: string) => void = () => {};
  const done = openAddress(() => new Promise((resolve) => (answer = resolve)), {
    opensTab: true,
    texts,
  });
  expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  expect(tab.location.replace).not.toHaveBeenCalled();
  answer("https://example.com/");
  await done;
  expect(tab.location.replace).toHaveBeenCalledWith("https://example.com/");
});

it.each(["javascript:alert(1)", "data:text/html,x", "/crm", ""])(
  "never goes to %j, whatever the server says",
  async (address) => {
    await openAddress(async () => address, { opensTab: true, texts });
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(tab.close).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith({ variant: "danger", title: "failed" });
  },
);

it("closes the tab and says why when the address is refused", async () => {
  await openAddress(() => Promise.reject(new Error("x")), {
    opensTab: true,
    texts: { ...texts, reason: () => "no value" },
  });
  expect(tab.close).toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith({ variant: "danger", title: "no value" });
});

it("says so when the browser blocks the tab", async () => {
  vi.mocked(window.open).mockReturnValue(null);
  await openAddress(async () => "https://example.com/", { opensTab: true, texts });
  expect(toast).toHaveBeenCalledWith({ variant: "danger", title: "blocked" });
});
