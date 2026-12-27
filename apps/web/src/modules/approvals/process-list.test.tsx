import { ConflictError } from "@crm/core/errors";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { stubServer } from "@/test/server";
import { ApprovalProcessListScreen } from "./approval-process-list-screen";
import { ReviewProcessListScreen } from "./review-process-list-screen";
import { testProcess } from "./test-process";
import type { ApprovalProcess } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PATH = "/crm/v2.1/settings/approval_processes";

function serve(list: ApprovalProcess[], extra = {}) {
  return stubServer({
    [`GET ${PATH}`]: () => ({ approval_processes: list }),
    ...extra,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("process list", () => {
  it("shows both review illustrations and a single first-process link when empty", async () => {
    stubServer({
      "GET /crm/v2.1/settings/review_processes": () => ({ review_processes: [] }),
    });
    render(
      <LanguageProvider language="tr">
        <ReviewProcessListScreen orgSlug="test-org" />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Bilgilerin El ile Gözden Geçirilmesi", level: 2 });
    const cards = within(screen.getByTestId("review-process-list-screen")).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: "Yeni Süreç Oluştur" }).getAttribute("href")).toBe(
      "/crm/test-org/settings/review-processes/new",
    );
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("offers a first process when there is none", async () => {
    serve([]);
    render(<ApprovalProcessListScreen orgSlug="test-org" />);
    await screen.findByText("No approval process has been set up yet.");
    expect(screen.getByRole("link", { name: "Create Approval Process" }).getAttribute("href")).toBe(
      "/crm/test-org/settings/approval-processes/new",
    );
  });

  it("speaks the user's language", async () => {
    serve([]);
    render(
      <LanguageProvider language="tr">
        <ApprovalProcessListScreen orgSlug="test-org" />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1 })).toHaveProperty(
      "textContent",
      expect.stringMatching(/Onay/),
    );
  });

  it("finds an approval process by its name", async () => {
    const user = userEvent.setup();
    serve([testProcess(), testProcess({ id: "b", name: "İndirim onayı" })]);
    render(<ApprovalProcessListScreen orgSlug="test-org" />);
    await screen.findByRole("link", { name: "Big deals" });
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "indirim");
    expect(screen.queryByRole("link", { name: "Big deals" })).toBeNull();
    expect(screen.getByRole("link", { name: "İndirim onayı" })).toBeTruthy();
    await user.type(screen.getByRole("searchbox", { name: "Search" }), " yok");
    expect(screen.queryAllByRole("link", { name: "İndirim onayı" })).toHaveLength(0);
  });

  it("saves the new order and shows the order the server stored", async () => {
    const user = userEvent.setup();
    const first = testProcess({ id: "a", name: "First" });
    const second = testProcess({ id: "b", name: "Second", position: 2 });
    const { calls } = serve([first, second], {
      [`POST ${PATH}/actions/reorder`]: () => ({ approval_processes: [second, first] }),
    });
    render(<ApprovalProcessListScreen orgSlug="test-org" />);
    await screen.findByRole("link", { name: "First" });
    await user.click(screen.getByRole("button", { name: "Reorder" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Move Second up" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({ ids: ["b", "a"] }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getAllByRole("link", { name: /^(First|Second)$/ }).map((link) => link.textContent),
    ).toEqual(["Second", "First"]);
  });

  it("switches a process off, and keeps a process whose delete the server refuses", async () => {
    const user = userEvent.setup();
    const process = testProcess();
    const { calls } = serve([process], {
      [`PATCH ${PATH}/process-1`]: () => ({ ...process, active: false }),
      [`DELETE ${PATH}/process-1`]: () => {
        throw new ConflictError("2 requests are open.");
      },
    });
    render(<ApprovalProcessListScreen orgSlug="test-org" />);
    await user.click(await screen.findByRole("switch", { name: /Big deals/ }));
    await screen.findByText("Inactive");
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ active: false });

    await user.click(screen.getByRole("button", { name: "More actions for Big deals" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alert")).textContent).toBe("2 requests are open.");
    expect(screen.getByRole("link", { name: "Big deals" })).toBeTruthy();
  });

  it("searches populated review processes and restores the list when cleared", async () => {
    const user = userEvent.setup();
    stubServer({
      "GET /crm/v2.1/settings/review_processes": () => ({
        review_processes: [
          testProcess({ kind: "review" }),
          testProcess({ id: "other", kind: "review", name: "Field check" }),
        ],
      }),
    });
    render(<ReviewProcessListScreen orgSlug="test-org" />);
    await screen.findByRole("link", { name: "Field check" });
    const search = screen.getByRole("searchbox", { name: "Search" });
    await user.type(search, "field");
    expect(screen.queryByRole("link", { name: "Big deals" })).toBeNull();
    await user.clear(search);
    expect(screen.getByRole("link", { name: "Big deals" })).toBeTruthy();
  });

  it("deletes a review process", async () => {
    const user = userEvent.setup();
    const { calls } = stubServer({
      "GET /crm/v2.1/settings/review_processes": () => ({
        review_processes: [testProcess({ kind: "review" })],
      }),
      "DELETE /crm/v2.1/settings/review_processes/process-1": () => null,
    });
    render(<ReviewProcessListScreen orgSlug="test-org" />);
    await user.click(await screen.findByRole("button", { name: "More actions for Big deals" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await screen.findByRole("heading", { name: "Review Information Manually" });
    // Without a process there is nothing to analyse yet.
    expect(screen.queryByRole("link", { name: "Analysis" })).toBeNull();
    expect(calls.at(-1)?.method).toBe("DELETE");
  });
});
