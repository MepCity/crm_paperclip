import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import type { MailSendingChange, MailSendingSettings } from "./mail-sending";
import { type OrganizationAddressActions, OrganizationAddresses } from "./organization-addresses";

afterEach(cleanup);
const closed: MailSendingSettings = {
  mode: "closed",
  testAddress: null,
  revision: 3,
  serverLimited: false,
};

function setup(
  start: MailSendingSettings = closed,
  change?: NonNullable<OrganizationAddressActions["change"]>,
) {
  let stored = start;
  const list = vi.fn(async () => ({ ok: true as const, value: [], sending: stored }));
  const save = vi.fn(
    change ??
      (async (input) => {
        const { mode, revision, ...rest } = input as MailSendingChange;
        stored = {
          ...stored,
          mode,
          revision: revision + 1,
          ...("testAddress" in rest ? { testAddress: rest.testAddress } : {}),
        };
        return { result: "sending_saved", sending: stored };
      }),
  );
  render(<OrganizationAddresses actions={{ list, change: save, add: vi.fn() }} />);
  return {
    list,
    save,
    user: userEvent.setup(),
    store: (next: MailSendingSettings) => {
      stored = next;
    },
  };
}
const section = async () => within(await screen.findByRole("region", { name: "Sending email" }));

it("shows the stored state and asks before it is opened to everybody", async () => {
  const { save, user } = setup();
  const own = await section();
  expect(own.getByRole("radio", { name: "Closed" })).toHaveProperty("checked", true);
  expect(own.getByRole("button", { name: "Save Sending Permission" })).toHaveProperty(
    "disabled",
    true,
  );
  await user.click(own.getByRole("radio", { name: "Open to everybody" }));
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  const question = await screen.findByRole("alertdialog");
  expect(question.textContent).toContain("real customers can receive email");
  await user.click(within(question).getByRole("button", { name: "Cancel" }));
  expect(save).not.toHaveBeenCalled();
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  await user.click(await screen.findByRole("button", { name: "Open to Everybody" }));
  await own.findByText("The setting for sending email was saved.");
  expect(save).toHaveBeenCalledExactlyOnceWith({ action: "sending", mode: "open", revision: 3 });
  // Closing needs no question, and uses the new revision.
  await user.click(own.getByRole("radio", { name: "Closed" }));
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({ action: "sending", mode: "closed", revision: 4 }),
  );
});

it("takes one valid address for the trial, and tells when the server limits sending", async () => {
  const { save, user } = setup({ ...closed, serverLimited: true });
  const own = await section();
  expect(own.getByText(/This server limits sending further/)).toBeTruthy();
  await user.click(own.getByRole("radio", { name: "Only to a test address" }));
  const address = own.getByRole("textbox", { name: /Test address/ });
  await user.type(address, "nobody");
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  expect(await own.findByText("Enter a valid email address.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  await user.clear(address);
  await user.type(address, "test@example.test");
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  await own.findByText("The setting for sending email was saved.");
  expect(save).toHaveBeenCalledExactlyOnceWith({
    action: "sending",
    mode: "test",
    testAddress: "test@example.test",
    revision: 3,
  });
});

it("tells when somebody else changed it, and shows what is stored now", async () => {
  const { user, store } = setup(closed, async () => {
    throw new Error("Somebody else changed this setting meanwhile.");
  });
  const own = await section();
  store({ ...closed, mode: "test", testAddress: "other@example.test", revision: 4 });
  await user.click(own.getByRole("radio", { name: "Open to everybody" }));
  await user.click(own.getByRole("button", { name: "Save Sending Permission" }));
  await user.click(await screen.findByRole("button", { name: "Open to Everybody" }));
  expect((await own.findByRole("alert")).textContent).toContain("Somebody else");
  await waitFor(() =>
    expect(own.getByRole("textbox", { name: /Test address/ })).toHaveProperty(
      "value",
      "other@example.test",
    ),
  );
});
