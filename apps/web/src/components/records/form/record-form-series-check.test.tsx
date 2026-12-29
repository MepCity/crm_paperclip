import { ForbiddenError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { tasksFormRules } from "@/modules/tasks/tasks-form-rules";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

const { fetchSeries, saveWithLater, applyToSeries } = vi.hoisted(() => ({
  fetchSeries: vi.fn(),
  saveWithLater: vi.fn(),
  applyToSeries: vi.fn(),
}));
vi.mock("../series/use-series", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSeries,
  saveWithLater,
  applyToSeries,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function opened() {
  const ctx = {
    orgId: "form-series-check",
    orgSlug: "form-series",
    orgName: "Form Series",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const task = await fixture.create("Tasks", { Owner: ctx.userId, Subject: "Weekly check" });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Form Author", email: "a@example.test" }],
  });
  const update = vi.spyOn(service, "update");
  const navigate = vi.fn();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          module: "Tasks",
          rules: tasksFormRules,
          variant: "activity",
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
          navigate,
        }}
        currentUserId={ctx.userId}
        recordId={task.id}
      />
    </ApiProvider>,
  );
  const user = userEvent.setup();
  const subject = await screen.findByRole("combobox", { name: "Subject" });
  await user.clear(subject);
  await user.type(subject, "Monthly check");
  return { user, update, navigate, task };
}

test("this and the later ones are saved with one request, and a refusal leaves the form open", async () => {
  fetchSeries.mockResolvedValue({ rule: "FREQ=DAILY;INTERVAL=1", upcoming: 3 });
  const { user, update, navigate, task } = await opened();
  saveWithLater.mockRejectedValueOnce(new ForbiddenError("Nothing was done to this series"));
  const save = async () => {
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "This and the later ones" }));
  };
  await save();
  expect(await screen.findByText(/Nothing was done to this series/)).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
  saveWithLater.mockResolvedValueOnce(undefined);
  await save();
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  expect(saveWithLater).toHaveBeenLastCalledWith(
    "form-series",
    expect.objectContaining({ apiName: "Tasks" }),
    task.id,
    {
      input: { Subject: "Monthly check" },
      seen: { Subject: "Weekly check" },
      fields: ["Subject"],
    },
  );
  expect(update).not.toHaveBeenCalled();
  expect(applyToSeries).not.toHaveBeenCalled();
});

test("nothing is saved while it is unknown whether later occurrences exist", async () => {
  fetchSeries.mockReset();
  fetchSeries.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { user, update } = await opened();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Nothing was saved/)).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  // The next try gets its answer: the task does not repeat, so it is saved.
  fetchSeries.mockResolvedValueOnce(null);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
});
