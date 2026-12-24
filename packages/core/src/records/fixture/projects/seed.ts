import { addDays } from "../../../format";
import type { FieldValue, RecordData } from "../../contract";
import { PROJECT_STATUSES, PROJECTS } from "../../projects";
import { milestones, projectsMetadata } from "./metadata";

export const fixtureProjectId = (index: number) => String(440000000000000000n + BigInt(index));
export const fixtureMilestoneId = (index: number) => String(450000000000000000n + BigInt(index));
const empty = (fields: readonly { apiName: string }[]): Record<string, FieldValue> =>
  Object.fromEntries(fields.map((field) => [field.apiName, null]));

/** One project of each status; the active one has two milestones. */
export function generateFixtureProjects(now: Date): RecordData[] {
  const stamp = now.toISOString();
  const today = stamp.slice(0, 10);
  return PROJECT_STATUSES.map((Status, index) => {
    const id = fixtureProjectId(index);
    return {
      id,
      fields: {
        ...empty(projectsMetadata.fields),
        id,
        Project_Name: `Project ${index + 1}`,
        Account_Name: { module: "Accounts", id: String(500000000000000000n + BigInt(index)) },
        Status,
        Start_Date: addDays(today, index * 7 - 14),
        End_Date: addDays(today, index * 7 + 28),
        Members: [],
        Progress: 0,
        Budget: 10_000 * (index + 1),
        Budgeted_Hours: 40 * (index + 1),
        Logged_Hours: 0,
        Billable_Hours: 0,
        Created_Time: stamp,
        Modified_Time: stamp,
        Locked__s: index === 4,
      },
    };
  });
}

export function generateFixtureMilestones(now: Date): RecordData[] {
  const stamp = now.toISOString();
  return ["Plan", "Delivery"].map((name, index) => {
    const id = fixtureMilestoneId(index);
    return {
      id,
      fields: {
        ...empty(milestones.metadata.fields),
        id,
        Milestone_Name: name,
        Project: { module: PROJECTS, id: fixtureProjectId(1) },
        Due_Date: addDays(stamp.slice(0, 10), 7 * (index + 1)),
        Sequence: index + 1,
        Created_Time: stamp,
        Modified_Time: stamp,
      },
    };
  });
}
