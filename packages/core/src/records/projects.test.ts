import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { AccessData } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { RecordData, RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";
import { createProjectFromTemplate, projectFrom, saveProjectAsTemplate } from "./project-templates";
import type { TemplateTask } from "./projects";
import type { RecordWriteEvent } from "./write-observer";

let orgId = "";
beforeEach(() => {
  orgId = randomUUID();
});
const people = ["ada", "bob", "eve"];
const access = (userId: string, edit: (p: ReturnType<typeof standardPermissions>) => void) => {
  const permissions = standardPermissions();
  edit(permissions);
  const data: AccessData = {
    orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions },
    fieldRows: [],
    roles: people.map((id) => ({ id, name: id, parentRoleId: null, shareWithPeers: false })),
    members: people.map((id) => ({ userId: id, roleId: id, profileId: "p" })),
    groupMembers: [],
    defaults: [],
    rules: [],
  };
  return async () => buildAccessSnapshot(data);
};
const heard: RecordWriteEvent[] = [];
const make = (
  userId = "ada",
  restricted = false,
  edit = (_: ReturnType<typeof standardPermissions>) => {},
) =>
  createFixtureRecordService(
    { orgId, orgSlug: "projects", orgName: "Projects", userId, role: "member" },
    {
      listMemberIds: async () => people,
      now: () => new Date("2027-01-04T09:00:00Z"),
      writeObserver: {
        assertEditable: async () => {},
        afterWrite: async (event) => {
          heard.push(event);
        },
      },
      ...(restricted ? { access: access(userId, edit) } : {}),
    },
  );
const project = async (extra: RecordInput = {}, service = make()) =>
  (await service.create("Projects", { Project_Name: "Bridge", ...extra })).id;
const task = async (
  project: string,
  start: string | null,
  end: string | null,
  extra: RecordInput = {},
) =>
  (
    await make().create("Tasks", {
      Subject: "Work",
      What_Id: { module: "Projects", id: project },
      Start_Date__s: start,
      Due_Date: end,
      ...extra,
    })
  ).id;
const fieldsOf = async (module: string, id: string) => (await make().get(module, id)).fields;
const daysOf = async (id: string) => {
  const { Start_Date__s, Due_Date } = await fieldsOf("Tasks", id);
  return [Start_Date__s, Due_Date];
};
const log = (task: string, minutes: number, extra: RecordInput = {}, service = make()) =>
  service.create("Project_Time_Logs", {
    Task: { module: "Tasks", id: task },
    Member: "ada",
    Log_Date: "2027-01-04",
    Minutes: minutes,
    ...extra,
  });

describe("a project", () => {
  it("starts as planned, needs its days in order and only members of the organization", async () => {
    const id = await project({ Members: ["bob", "bob"] });
    expect(await fieldsOf("Projects", id)).toMatchObject({
      Status: "Planned",
      Progress: 0,
      Logged_Hours: 0,
      Owner: "ada",
      Members: ["bob"],
    });
    await expect(
      make().update("Projects", id, { Start_Date: "2027-02-02", End_Date: "2027-02-01" }),
    ).rejects.toMatchObject({ fieldErrorTexts: { End_Date: [{ key: "campaignEndBeforeStart" }] } });
    await expect(make().update("Projects", id, { Members: ["stranger"] })).rejects.toMatchObject({
      fieldErrorTexts: { Members: [{ key: "chooseMember" }] },
    });
    await expect(make().update("Projects", id, { Progress: 50 })).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("follows its tasks, however they come, go or change", async () => {
    const id = await project();
    const progress = async (of = id) => (await fieldsOf("Projects", of)).Progress;
    const first = await task(id, null, null);
    const second = await task(id, null, null);
    const third = await task(id, null, null);
    await make().update("Tasks", first, { Status: "Completed" });
    expect(await progress()).toBe(33);
    await make().massUpdate("Tasks", [second, third], { Status: "Completed" });
    expect(await progress()).toBe(100);
    await make().update("Tasks", third, { Status: "In Progress" });
    expect(await progress()).toBe(66);
    await make().delete("Tasks", [third]);
    expect(await progress()).toBe(100);
    const bin = (await make().recycleBin.list()).entries[0];
    await make().recycleBin.restore([bin?.id ?? ""]);
    expect(await progress()).toBe(66);
    const other = await project({ Project_Name: "Tunnel" });
    await make().update("Tasks", first, { What_Id: { module: "Projects", id: other } });
    expect([await progress(), await progress(other)]).toEqual([50, 100]);
  });
});

describe("tasks that wait for others", () => {
  it("move to later days with the ones before them and keep their length", async () => {
    const id = await project();
    const a = await task(id, "2027-01-04", "2027-01-06");
    const b = await task(id, "2027-01-07", "2027-01-09", { Depends_On__s: [a] });
    const c = await task(id, "2027-01-10", "2027-01-10", { Depends_On__s: [b] });
    const free = await task(id, "2027-01-07", "2027-01-08");
    heard.length = 0;
    await make().update("Tasks", a, { Due_Date: "2027-01-08" });
    expect(await daysOf(b)).toEqual(["2027-01-09", "2027-01-11"]);
    expect(await daysOf(c)).toEqual(["2027-01-12", "2027-01-12"]);
    expect(await daysOf(free)).toEqual(["2027-01-07", "2027-01-08"]);
    // The history and whoever watches saved tasks (reminders, rules) learn of both.
    expect(heard.map(({ record }) => record.id).sort()).toEqual([a, b, c].sort());
    expect(heard.find(({ record }) => record.id === b)?.previous?.fields.Due_Date).toBe(
      "2027-01-09",
    );
    const events = (await make().history.list("Tasks", b, { perPage: 10 })).events;
    expect(events[0]?.changes.map(({ apiName }) => apiName)).toEqual(
      expect.arrayContaining(["Start_Date__s", "Due_Date"]),
    );
    // Earlier is allowed and pulls nothing back.
    await make().update("Tasks", a, { Due_Date: "2027-01-04" });
    expect(await daysOf(b)).toEqual(["2027-01-09", "2027-01-11"]);
  });

  it("cannot start too early, but move behind a dependency that is new", async () => {
    const id = await project();
    const a = await task(id, "2027-01-04", "2027-01-06", { Subject: "Foundation" });
    const b = await task(id, "2027-01-05", "2027-01-08");
    await make().update("Tasks", b, { Depends_On__s: [a] });
    expect(await daysOf(b)).toEqual(["2027-01-07", "2027-01-10"]);
    await expect(
      make().update("Tasks", b, { Start_Date__s: "2027-01-06", Due_Date: "2027-01-09" }),
    ).rejects.toMatchObject({
      fieldErrorTexts: {
        Start_Date__s: [
          { key: "taskTooEarly", values: { task: "Foundation", date: "2027-01-07" } },
        ],
      },
    });
    // Work that is done holds nobody back.
    await make().update("Tasks", a, { Status: "Completed" });
    await make().update("Tasks", b, { Start_Date__s: "2027-01-05", Due_Date: "2027-01-08" });
    expect(await daysOf(b)).toEqual(["2027-01-05", "2027-01-08"]);
  });

  it("never wait for each other, for themselves or for another project", async () => {
    const id = await project();
    const a = await task(id, null, null);
    const b = await task(id, null, null, { Depends_On__s: [a] });
    const c = await task(id, null, null, { Depends_On__s: [b] });
    const elsewhere = await task(await project({ Project_Name: "Other" }), null, null);
    for (const [wanted, key] of [
      [[c], "projectCycle"],
      [[a], "projectCycle"],
      [[elsewhere], "projectDependency"],
      [["1"], "projectDependency"],
    ] as const)
      await expect(make().update("Tasks", a, { Depends_On__s: [...wanted] })).rejects.toMatchObject(
        { fieldErrorTexts: { Depends_On__s: [{ key }] } },
      );
  });

  it("keep their length when only the due date moves, as in the calendar", async () => {
    const id = await project();
    const a = await task(id, "2027-01-11", "2027-01-13");
    await make().update("Tasks", a, { Due_Date: "2027-01-08" });
    expect(await daysOf(a)).toEqual(["2027-01-06", "2027-01-08"]);
    await expect(make().update("Tasks", a, { Start_Date__s: "2027-01-09" })).rejects.toMatchObject({
      fieldErrorTexts: { Start_Date__s: [{ key: "taskDueBeforeStart" }] },
    });
  });

  it("lose what belongs to the project when they leave it", async () => {
    const id = await project();
    const milestone = await make().create("Project_Milestones", {
      Milestone_Name: "Permit",
      Project: { module: "Projects", id },
    });
    const a = await task(id, null, null);
    const b = await task(id, "2027-01-04", null, {
      Depends_On__s: [a],
      Milestone__s: { module: "Project_Milestones", id: milestone.id },
    });
    expect((await fieldsOf("Tasks", b)).Sequence__s).toBe(2);
    const other = await project({ Project_Name: "Other" });
    await expect(
      task(other, null, null, { Milestone__s: { module: "Project_Milestones", id: milestone.id } }),
    ).rejects.toMatchObject({ fieldErrorTexts: { Milestone__s: [{ key: "projectMilestone" }] } });
    await make().update("Tasks", b, { What_Id: null });
    expect(await fieldsOf("Tasks", b)).toMatchObject({
      Start_Date__s: null,
      Milestone__s: null,
      Depends_On__s: null,
      Sequence__s: null,
    });
  });
});

describe("time records", () => {
  it("add up in the project and go with their task", async () => {
    const id = await project();
    const a = await task(id, null, null);
    const b = await task(id, null, null);
    await log(a, 90, { Billable: true });
    const second = await log(b, 20);
    const hours = async (of = id) => {
      const { Logged_Hours, Billable_Hours } = await fieldsOf("Projects", of);
      return [Logged_Hours, Billable_Hours];
    };
    expect(await hours()).toEqual([1.83, 1.5]);
    await make().update("Project_Time_Logs", second.id, { Minutes: 30, Billable: true });
    expect(await hours()).toEqual([2, 2]);
    const other = await project({ Project_Name: "Other" });
    await make().update("Tasks", b, { What_Id: { module: "Projects", id: other } });
    expect([await hours(), await hours(other)]).toEqual([
      [1.5, 1.5],
      [0.5, 0.5],
    ]);
    await make().delete("Tasks", [a]);
    expect(await hours()).toEqual([0, 0]);
    await expect(log(b, 0)).rejects.toMatchObject({
      fieldErrorTexts: { Minutes: [{ key: "timeLogMinutes" }] },
    });
    const loose = await make().create("Tasks", { Subject: "Loose" });
    await expect(log(loose.id, 10)).rejects.toMatchObject({
      fieldErrorTexts: { Task: [{ key: "timeLogTask" }] },
    });
  });
});

describe("who may do what", () => {
  it("lets members read the project, its tasks and milestones, and log their own time", async () => {
    const id = await project({ Members: ["bob"] });
    const a = await task(id, null, null);
    const milestone = await make().create("Project_Milestones", {
      Milestone_Name: "Permit",
      Project: { module: "Projects", id },
    });
    const bob = make("bob", true);
    const eve = make("eve", true);
    for (const [module, record] of [
      ["Projects", id],
      ["Tasks", a],
      ["Project_Milestones", milestone.id],
    ] as const) {
      expect((await bob.get(module, record)).id).toBe(record);
      await expect(eve.get(module, record)).rejects.toMatchObject({ code: "not_found" });
    }
    await expect(bob.update("Projects", id, { Status: "Active" })).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(bob.update("Tasks", a, { Status: "Completed" })).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(
      bob.create("Project_Milestones", {
        Milestone_Name: "Mine",
        Project: { module: "Projects", id },
      }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    const own = await log(a, 30, { Member: "bob" }, bob);
    await bob.update("Project_Time_Logs", own.id, { Minutes: 45 });
    await expect(log(a, 30, { Member: "ada" }, bob)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(log(a, 30, { Member: "eve" }, eve)).rejects.toMatchObject({
      code: expect.stringMatching(/validation|not_found/),
    });
    expect((await fieldsOf("Projects", id)).Logged_Hours).toBe(0.75);
  });

  it("opens the tasks of a project to whoever may edit the project", async () => {
    const bob = make("bob", true);
    const id = await project({}, bob);
    const a = await task(id, null, null);
    await bob.update("Tasks", a, { Status: "Completed" });
    expect((await bob.get("Projects", id)).fields.Progress).toBe(100);
    await expect(bob.delete("Tasks", [a])).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("follows the profile", async () => {
    const id = await project({ Members: ["bob"] });
    const a = await task(id, null, null);
    const noProjects = make("bob", true, (permissions) => {
      Object.assign(permissions.modules as object, {
        Projects: { view: false, create: false, edit: false, delete: false },
      });
    });
    await expect(noProjects.get("Projects", id)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(noProjects.get("Tasks", a)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a deleted project", () => {
  it("takes its plan along and brings it back", async () => {
    const id = await project();
    const rows: [string, string][] = [["Projects", id]];
    const milestone: RecordData = await make().create("Project_Milestones", {
      Milestone_Name: "Permit",
      Project: { module: "Projects", id },
    });
    const a = await task(id, null, null, {
      Milestone__s: { module: "Project_Milestones", id: milestone.id },
    });
    rows.push(["Project_Milestones", milestone.id], ["Tasks", a]);
    rows.push(["Project_Time_Logs", (await log(a, 60)).id]);
    const read = () => Promise.all(rows.map(([module, row]) => fieldsOf(module, row)));
    const before = await read();
    await make().delete("Projects", [id]);
    for (const [module, row] of rows)
      await expect(make().get(module, row)).rejects.toMatchObject({ code: "not_found" });
    const entry = (await make().recycleBin.list()).entries[0];
    await make().recycleBin.restore([entry?.id ?? ""]);
    expect(await read()).toEqual(before);
  });
});

describe("templates", () => {
  const plan = {
    Template_Name: "Site",
    Milestones: [{ key: "m1", name: "Permit", due: 10 }],
    Tasks: [
      {
        key: "t1",
        subject: "Draw",
        milestone: "m1",
        start: 0,
        days: 5,
        priority: null,
        description: null,
        after: [],
      },
      {
        key: "t2",
        subject: "Send",
        milestone: null,
        start: 5,
        days: 1,
        priority: "High",
        description: null,
        after: ["t1"],
      },
    ],
  } satisfies RecordInput;
  it("keep a plan whose rows fit together, under one name", async () => {
    const saved = await make().create("Project_Templates", plan);
    expect(saved.fields.Tasks).toEqual(plan.Tasks);
    await expect(
      make().create("Project_Templates", { ...plan, Template_Name: " site " }),
    ).rejects.toMatchObject({
      fieldErrorTexts: { Template_Name: [{ key: "projectTemplateName" }] },
    });
    const [first, second] = plan.Tasks;
    for (const Tasks of [
      [{ ...first, after: ["t2"] }, second],
      [{ ...first, milestone: "gone" }],
      [{ ...first, days: 0 }],
      [first, first],
    ])
      await expect(
        make().create("Project_Templates", {
          ...plan,
          Template_Name: "Other",
          Tasks: Tasks as (typeof plan)["Tasks"],
        }),
      ).rejects.toMatchObject({ fieldErrorTexts: { Tasks: [{ key: "projectTemplatePlan" }] } });
  });

  it("make a project at days counted from its start", async () => {
    const { id } = await make().create("Project_Templates", { ...plan, Budgeted_Hours: 12 });
    await expect(
      createProjectFromTemplate(make(), id, { Project_Name: "New" }),
    ).rejects.toMatchObject({ fieldErrorTexts: { Start_Date: [{ key: "requiredField" }] } });
    const made = await createProjectFromTemplate(make(), id, {
      Project_Name: "New",
      Start_Date: "2027-03-01",
    });
    expect(made.fields).toMatchObject({ Budgeted_Hours: 12, Progress: 0 });
    // What a project holds is what its own template says.
    const again = await saveProjectAsTemplate(make(), made.id, { name: "Copy" });
    const rows = again.fields.Tasks as unknown as TemplateTask[];
    const [first, second] = rows as [TemplateTask, TemplateTask];
    expect(rows).toHaveLength(plan.Tasks.length);
    expect(rows.map(({ subject, start, days }) => ({ subject, start, days }))).toEqual(
      plan.Tasks.map(({ subject, start, days }) => ({ subject, start, days })),
    );
    expect(second.after).toEqual([first.key]);
    expect((again.fields.Milestones as unknown[]).length).toBe(plan.Milestones.length);
    expect(again.fields.Budgeted_Hours).toBe(12);
  });

  it("make nothing when one row is refused, and forget who did what", async () => {
    const id = await project({ Start_Date: "2027-01-10" });
    const survey = await task(id, "2027-01-04", "2027-01-08", { Status: "Completed" });
    await task(id, "2027-01-06", "2027-01-07", { Subject: "Early", Depends_On__s: [survey] });
    const template = await saveProjectAsTemplate(make(), id, { name: "Early start" });
    const made = await createProjectFromTemplate(make(), template.id, {
      Project_Name: "Second",
      Start_Date: "2027-02-01",
    });
    const tasks = await make().list("Tasks", {
      viewId: "all-tasks",
      page: 1,
      perPage: 100,
      filters: { field: "What_Id", comparator: "equal", value: made.id },
    });
    const early = tasks.records.find(({ fields }) => fields.Subject === "Early");
    expect(tasks.records.every(({ fields }) => fields.Status === "Not Started")).toBe(true);
    // The first task is not finished here, so the second one waits for it.
    expect(early?.fields).toMatchObject({ Start_Date__s: "2027-02-06", Due_Date: "2027-02-07" });

    const count = async () =>
      (await make().list("Projects", { viewId: "all-projects", page: 1, perPage: 100 })).records
        .length;
    const before = await count();
    const service = make();
    const refusing = {
      ...service,
      create: async (...args: Parameters<typeof service.create>) => {
        if (args[1].Subject === "Early") throw new Error("refused");
        return service.create(...args);
      },
    };
    await expect(
      createProjectFromTemplate(refusing, template.id, {
        Project_Name: "Refused",
        Start_Date: "2027-02-01",
      }),
    ).rejects.toThrow("refused");
    expect(await count()).toBe(before);
  });

  it("start from a deal or an account", () => {
    const account = { module: "Accounts", id: "7" };
    expect(
      projectFrom("Deals", {
        id: "3",
        fields: { Deal_Name: "Roof", Account_Name: account, Amount: 5 },
      } as RecordData),
    ).toEqual({
      Project_Name: "Roof",
      Deal_Name: { module: "Deals", id: "3" },
      Account_Name: account,
      Budget: 5,
    });
    expect(
      projectFrom("Accounts", { id: "7", fields: { Account_Name: "Acme" } } as RecordData),
    ).toEqual({ Project_Name: "Acme", Account_Name: account });
  });
});
