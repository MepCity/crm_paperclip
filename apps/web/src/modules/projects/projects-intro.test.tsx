import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { ProjectsIntro } from "./projects-intro";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/shell/page-title", () => ({ PageTitle: () => null }));
const actions = vi.hoisted(() => ({ installAppAction: vi.fn(), hideProjectsTab: vi.fn() }));
vi.mock("@/components/shell/app-actions", () => ({ installAppAction: actions.installAppAction }));
vi.mock("../teamspaces/actions", () => ({ hideProjectsTab: actions.hideProjectsTab }));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

test("an administrator starts using projects, and sees why it did not work", async () => {
  actions.installAppAction.mockResolvedValueOnce({ status: "error", message: "Not now." });
  actions.installAppAction.mockResolvedValueOnce({ status: "success" });
  const user = userEvent.setup();
  render(<ProjectsIntro orgSlug="acme" canStart />);
  expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
    "Connect",
    "Track",
    "Deliver",
  ]);
  await user.click(screen.getByRole("button", { name: "Get Started" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Not now.");
  expect(router.push).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Get Started" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme/tab/Projects"));
  expect(actions.installAppAction).toHaveBeenLastCalledWith("acme", "projects");
});

test("everybody may take the entry out of their own menu", async () => {
  actions.hideProjectsTab.mockResolvedValueOnce({ status: "success" });
  render(<ProjectsIntro orgSlug="acme" canStart={false} />);
  expect(screen.queryByRole("button", { name: "Get Started" })).toBeNull();
  expect(screen.getByText("An administrator can start using projects.")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Don't show this tab again." }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme"));
});
