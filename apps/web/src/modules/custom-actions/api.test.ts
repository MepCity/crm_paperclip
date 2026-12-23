import { afterEach, expect, it, vi } from "vitest";
import { fetchButtons, fetchLinks } from "./api";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["links", fetchLinks],
  ["buttons", fetchButtons],
])("stays on the page when the session ended while %s are read", async (_name, read) => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { pathname: "/dev/ui", search: "", assign } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  await expect(read("acme", "Leads")).rejects.toThrow();
  expect(assign).not.toHaveBeenCalled();
});
