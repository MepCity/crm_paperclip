import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiProvider } from "@/lib/api/client/provider";
import { useUsedLists } from "./use-used-lists";

afterEach(() => vi.unstubAllGlobals());

const answers: Record<string, unknown> = {
  webform_usage: { submissions: [] },
  journeys: { instances: [{ id: "1" }] },
  "ad-attribution": { attribution: null, canEdit: true, options: { campaigns: [] } },
};

it("offers only the conditional lists that have something to show", async () => {
  const fetch = vi.fn(async (input: string) => {
    const path = String(input).split("?")[0] ?? "";
    const name = Object.keys(answers).find((key) =>
      path.replaceAll("_", "-").endsWith(key.replaceAll("_", "-")),
    );
    return Response.json(answers[name ?? ""] ?? {});
  });
  vi.stubGlobal("fetch", fetch);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider orgSlug="acme">{children}</ApiProvider>
  );
  const { result } = renderHook(
    () => useUsedLists("Leads", "1", ["webform-usage", "journeys", "ad-attribution", "notes"]),
    { wrapper },
  );

  await waitFor(() => expect([...result.current]).toEqual(["journeys"]));
  expect(fetch).toHaveBeenCalledTimes(3);
});
