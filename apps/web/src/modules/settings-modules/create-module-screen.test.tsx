// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateModuleScreen } from "./create-module-screen";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockClear();
});

const profiles = [
  { id: "a", name: "Administrator", kind: "administrator" },
  { id: "s", name: "Standard", kind: "standard" },
  { id: "c", name: "Interns", kind: "custom" },
];
const show = (reply: () => Response) => {
  const fetch = vi.fn(async (_path: string, _init?: RequestInit) => reply());
  vi.stubGlobal("fetch", fetch);
  render(<CreateModuleScreen orgSlug="acme" profiles={profiles} />);
  return fetch;
};
const plural = () => screen.getAllByRole("textbox")[0] as HTMLElement;
const singular = () => screen.getAllByRole("textbox")[1] as HTMLElement;

describe("CreateModuleScreen", () => {
  it("asks for both names before anything is sent", async () => {
    const fetch = show(() => new Response("{}"));
    await userEvent.click(screen.getByRole("button", { name: "Save and Close" }));
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the names with the chosen profiles and opens the layout", async () => {
    const fetch = show(
      () => new Response(JSON.stringify({ modules: [{ api_name: "CustomModule4" }] })),
    );
    await userEvent.type(plural(), "Projects");
    await userEvent.type(singular(), "Project{Enter}");
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/crm/acme/settings/modules/CustomModule4/layouts?edit=1"),
    );
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      modules: [
        {
          singular_label: "Project",
          plural_label: "Projects",
          profiles: [{ id: "a" }, { id: "s" }],
        },
      ],
    });
  });

  it("shows a name clash at its field until the name changes", async () => {
    show(
      () =>
        new Response(
          JSON.stringify({
            message: "x",
            details: { fields: { plural: ["Another module already has this name."] } },
          }),
          { status: 422 },
        ),
    );
    await userEvent.type(plural(), "Leads");
    await userEvent.type(singular(), "Lead");
    await userEvent.click(screen.getByRole("button", { name: "Save and Close" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already has this name");
    expect(push).not.toHaveBeenCalled();
    await userEvent.type(plural(), "x");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
