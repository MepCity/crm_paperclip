import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { tasksFormRules } from "@/modules/tasks/tasks-form-rules";
import { render } from "@/test/render";
import { RecordFormScreen } from "./record-form-screen";

const fetchSeries = vi.hoisted(() => vi.fn());
vi.mock("../series/use-series", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSeries,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("nothing is saved while it is unknown whether later occurrences exist", async () => {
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
  fetchSeries.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          module: "Tasks",
          rules: tasksFormRules,
          variant: "activity",
          paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
          navigate: vi.fn(),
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
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Nothing was saved/)).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  // The next try gets its answer: the task does not repeat, so it is saved.
  fetchSeries.mockResolvedValueOnce(null);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
});
