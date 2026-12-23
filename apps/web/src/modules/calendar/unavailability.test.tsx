import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { apiFetch } from "@/lib/api/client/fetch";
import { render } from "@/test/render";
import { UnavailableDialog } from "./unavailability";

vi.mock("@/lib/api/client/fetch", () => ({ apiFetch: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const open = (span: { allDay: boolean; start: string; end: string }) => {
  const onSaved = vi.fn();
  render(
    <UnavailableDialog
      orgSlug="acme"
      span={span}
      timeZone="Europe/Istanbul"
      onClose={() => {}}
      onSaved={onSaved}
    />,
  );
  return onSaved;
};

test("saves the period as Istanbul instants with its comment", async () => {
  vi.mocked(apiFetch).mockResolvedValue({});
  const user = userEvent.setup();
  const saved = open({ allDay: false, start: "2026-12-24T09:00", end: "2026-12-24T10:00" });
  await user.type(screen.getByRole("textbox", { name: "Comments" }), "Doctor");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(vi.mocked(apiFetch).mock.calls[0]?.[2]).toEqual({
    method: "POST",
    body: {
      startsAt: "2026-12-24T06:00:00.000Z",
      endsAt: "2026-12-24T07:00:00.000Z",
      allDay: false,
      comments: "Doctor",
    },
  });
});

test("an all-day period runs to the midnight after its last day", async () => {
  vi.mocked(apiFetch).mockResolvedValue({});
  const user = userEvent.setup();
  const saved = open({ allDay: true, start: "2026-12-24T00:00", end: "2026-12-26T00:00" });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(vi.mocked(apiFetch).mock.calls[0]?.[2]).toMatchObject({
    body: { startsAt: "2026-12-23T21:00:00.000Z", endsAt: "2026-12-25T21:00:00.000Z" },
  });
});
