import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider } from "@/lib/preferences";
import { render } from "@/test/render";
import { PlanCardBody } from "./plan-card";
import { CreateProjectDialog, SaveAsTemplateDialog } from "./template-dialogs";
import { TimeCardBody } from "./time-card";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

let org = 0;
beforeEach(() => {
  org += 1;
});
afterEach(cleanup);

async function setUp() {
  const records = createFixtureRecordService(
    {
      orgId: `project-plan-${org}`,
      orgSlug: "example",
      orgName: "Example",
      userId: "ada",
      role: "admin",
    },
    { system: true, listMemberIds: async () => ["ada", "can"] },
  );
  const project = await records.create("Projects", { Project_Name: "Bridge", Budgeted_Hours: 2 });
  const milestone = await records.create("Project_Milestones", {
    Milestone_Name: "Permit",
    Due_Date: "2027-01-15",
    Project: { module: "Projects", id: project.id },
  });
  const task = (Subject: string, extra: RecordInput = {}) =>
    records.create("Tasks", {
      Subject,
      What_Id: { module: "Projects", id: project.id },
      ...extra,
    });
  const survey = await task("Survey", {
    Start_Date__s: "2027-01-04",
    Due_Date: "2027-01-06",
    Milestone__s: { module: "Project_Milestones", id: milestone.id },
  });
  const build = await task("Build", {
    Start_Date__s: "2027-01-07",
    Due_Date: "2027-01-08",
    Depends_On__s: [survey.id],
  });
  const show = (node: React.ReactNode) =>
    render(
      <ApiProvider
        orgSlug="example"
        service={createClientRecordService(records, {
          listUsers: async () => [
            { id: "ada", userId: "ada", name: "Ada", email: "ada@example.com" },
            { id: "can", userId: "can", name: "Can", email: "can@example.com" },
          ],
        })}
      >
        <PreferenceProvider orgSlug="example" userId="ada">
          {node}
        </PreferenceProvider>
      </ApiProvider>,
    );
  const read = async (id: string) => (await records.get("Tasks", id)).fields;
  return { records, project, milestone, survey, build, show, read, user: userEvent.setup() };
}

test("lists the tasks under their milestones and completes, reorders and removes them", async () => {
  const { project, records, survey, show, read, user } = await setUp();
  show(<PlanCardBody project={project} taskHref={(id) => `/tasks/${id}`} />);
  expect((await screen.findByRole("link", { name: "Survey" })).getAttribute("href")).toBe(
    `/tasks/${survey.id}`,
  );
  const row = within(screen.getByRole("link", { name: "Build" }).closest("tr") as HTMLElement);
  expect(row.getByText("Survey")).toBeTruthy();
  expect(row.getByText("2 days")).toBeTruthy();

  await user.click(screen.getByRole("checkbox", { name: "Survey is completed" }));
  await waitFor(async () => expect((await read(survey.id)).Status).toBe("Completed"));
  expect((await records.get("Projects", project.id)).fields.Progress).toBe(50);
  expect(await screen.findByText(/1 of 1 completed/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Delete Permit" }));
  await user.click(await screen.findByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByText("Permit")).toBeNull());
  expect(screen.getByRole("link", { name: "Survey" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Move Build up" }));
  await waitFor(() =>
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Build",
      "Survey",
    ]),
  );
});

test("a new task gets its place in the plan; a refusal stays in the window", async () => {
  const { project, survey, build, records, show, read, user } = await setUp();
  show(<PlanCardBody project={project} taskHref={(id) => id} />);
  await user.click(await screen.findByRole("button", { name: "New task in Permit" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  const dialog = within(screen.getByRole("dialog"));
  expect((await dialog.findAllByText(/cannot be empty/)).length).toBeGreaterThan(0);
  await user.type(dialog.getByRole("textbox", { name: /Subject/ }), "Sign");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const link = await screen.findByRole("link", { name: "Sign" });
  const made = await read(link.getAttribute("href") ?? "");
  expect(made).toMatchObject({ Sequence__s: 3, What_Id: { id: project.id } });
  expect(made.Milestone__s).toMatchObject({ module: "Project_Milestones" });

  // Survey cannot wait for Build, which waits for Survey.
  await user.click(screen.getByRole("button", { name: "Edit Survey" }));
  await user.click(await screen.findByRole("button", { name: /Waits For/ }));
  await user.click(await screen.findByRole("option", { name: "Build" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/wait for each other/)).toBeTruthy();
  expect((await records.get("Tasks", survey.id)).fields.Depends_On__s ?? []).toEqual([]);
  expect((await read(build.id)).Depends_On__s).toEqual([survey.id]);
});

test("bars move with the arrow keys, and what waits for them moves along", async () => {
  const { project, survey, build, show, read, user } = await setUp();
  show(<PlanCardBody project={project} taskHref={(id) => id} />);
  await user.click(await screen.findByRole("button", { name: "Timeline" }));
  const bar = screen.getByRole("button", { name: /^Survey, / });
  expect(screen.getByRole("img", { name: /Milestone Permit/ })).toBeTruthy();
  bar.focus();
  await user.keyboard("{ArrowRight}{ArrowRight}{Escape}");
  expect((await read(survey.id)).Start_Date__s).toBe("2027-01-04");
  // Leaving the bar stores the move at once.
  await user.keyboard("{ArrowRight}{ArrowRight}{Tab}");
  await waitFor(async () =>
    expect(await read(survey.id)).toMatchObject({
      Start_Date__s: "2027-01-06",
      Due_Date: "2027-01-08",
    }),
  );
  expect(await read(build.id)).toMatchObject({
    Start_Date__s: "2027-01-09",
    Due_Date: "2027-01-10",
  });
  expect(await screen.findByText(/1 task that waits for it moved along/)).toBeTruthy();
  screen.getByRole("button", { name: /^Build, / }).focus();
  await user.keyboard("{Shift>}{ArrowRight}{/Shift}{Tab}");
  await waitFor(async () => expect((await read(build.id)).Due_Date).toBe("2027-01-11"));
  expect((await read(build.id)).Start_Date__s).toBe("2027-01-09");
});

test("time records add up against the budget", async () => {
  const { project, survey, records, show, user } = await setUp();
  show(<TimeCardBody project={project} />);
  await user.click(await screen.findByRole("button", { name: "New Time Record" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: /^Task/ }));
  await user.click(await screen.findByRole("option", { name: "Survey" }));
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect(await dialog.findByText(/at most 24 hours/)).toBeTruthy();
  const hours = dialog.getByRole("textbox", { name: "Hours" });
  await user.clear(hours);
  await user.type(hours, "3");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("3 h 0 min")).toBeTruthy();
  const stored = await records.get("Projects", project.id);
  expect(stored.fields).toMatchObject({ Logged_Hours: 3, Billable_Hours: 3 });
  cleanup();
  show(<TimeCardBody project={stored} />);
  expect(await screen.findByText(/3 of 2 budgeted hours spent/)).toBeTruthy();
  expect(screen.getByText(/1 hours over the budget/)).toBeTruthy();
  expect(await screen.findByText("Survey")).toBeTruthy();
  expect(survey.id).toBeTruthy();
});

test("a plan is kept as a template and becomes the next project", async () => {
  const { project, records, show, user } = await setUp();
  const saved = vi.fn();
  show(<SaveAsTemplateDialog project={project} onClose={saved} />);
  const name = await screen.findByRole("textbox", { name: /Template Name/ });
  await user.clear(name);
  await user.type(name, "Bridge plan");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  cleanup();

  const closed = vi.fn();
  show(<CreateProjectDialog initial={{ Project_Name: "Roof", Budget: 10 }} onClose={closed} />);
  await user.click(await screen.findByRole("button", { name: /^Template/ }));
  await user.click(await screen.findByRole("option", { name: "Bridge plan" }));
  expect(screen.getByText("1 milestone, 2 tasks, 12 days")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/required/)).toBeTruthy();
  expect(closed).not.toHaveBeenCalled();
  await user.type(await screen.findByRole("textbox", { name: /Start Date/ }), "2027-03-01");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  const id = String(push.mock.lastCall?.[0]).split("/").pop() ?? "";
  expect((await records.get("Projects", id)).fields).toMatchObject({
    Project_Name: "Roof",
    Start_Date: "2027-03-01",
    Budget: 10,
    Budgeted_Hours: 2,
  });
  cleanup();

  // The template takes another name; Enter renames and creates no project.
  push.mockClear();
  show(<CreateProjectDialog onClose={closed} />);
  await user.click(await screen.findByRole("button", { name: /^Template/ }));
  await user.click(await screen.findByRole("option", { name: "Bridge plan" }));
  await user.click(screen.getByRole("button", { name: "Rename this template" }));
  const renamed = screen.getByRole("textbox", { name: /Template Name/ });
  await user.clear(renamed);
  await user.type(renamed, "Viaduct plan{Enter}");
  await waitFor(() => expect(screen.queryByRole("textbox", { name: /Template Name/ })).toBeNull());
  expect((await screen.findAllByText("Viaduct plan")).length).toBeGreaterThan(0);
  expect(push).not.toHaveBeenCalled();
  cleanup();

  // The template goes, the project made from it stays.
  show(<CreateProjectDialog onClose={closed} />);
  await user.click(await screen.findByRole("button", { name: /^Template/ }));
  await user.click(await screen.findByRole("option", { name: "Viaduct plan" }));
  await user.click(screen.getByRole("button", { name: "Delete this template" }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByText(/12 days/)).toBeNull());
  expect((await records.get("Projects", id)).fields.Project_Name).toBe("Roof");
});
