import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { RecentItemsButton } from "./recent-items";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("lists the records opened last and opens the chosen one", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ data: [{ module: "Leads", id: "7", name: "Ada Lovelace" }] }),
  );
  const user = userEvent.setup();
  render(<RecentItemsButton orgSlug="acme" />);

  await user.click(screen.getByRole("button", { name: "Recent items" }));
  await user.click(await screen.findByRole("button", { name: /Ada Lovelace/ }));

  expect(navigation.push).toHaveBeenCalledWith("/crm/acme/tab/Leads/7");
});
