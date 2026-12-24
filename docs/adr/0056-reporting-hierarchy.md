# ADR 0056 — Reporting hierarchy

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0043](0043-sandbox-and-copy-customization.md)

An organization chooses whose records people see besides their own: those of the people in the roles
below theirs (the default), or those of the people who report to them. The rules come from the
reference's public help pages; what they leave open is marked "guess".

## Rules

| Subject | Rule |
| --- | --- |
| Where | Company settings, Hierarchy Preference. Only the Administrator profile chooses |
| Manager | Each person has one or none. Nobody reports to themselves or, through others, to somebody below them |
| Sight | Whoever a person sees through the hierarchy: direct reports, theirs, and so on, whatever the roles are |
| Peers | A role's "share with peers" has no effect while managers decide |
| People without a manager | Seen by administrators only (preselected), or also by everybody in a role above theirs |
| Switching | Shows who will see more or fewer people, who has no manager and how many rules follow, and asks. If rights change in between, it asks again |
| Going back | Roles and lines are both kept, whichever decides; forecast targets are kept per row of each hierarchy |
| Leaving | Removing a member with reports asks for their new manager; the leaver's own is offered. Without an answer they have none |

## One place

`packages/core/src/access/hierarchy.ts` builds the tree of an organization from roles, members and the
choice. `below(userId)` is the only answer to "who is below this person". The other questions about
people are answered by the same tree: the holders of a role with everybody below them
(`roleAndBelow`), peers and managers. `descendantRoleIds` stays for questions about roles alone.

The choice rides on the version of the rights (`access_versions`), which every request reads with the
membership. A switch raises it, so each server process works with the new tree from its next request.

## Everything that asks who is below

| Place | How it follows |
| --- | --- |
| Records: page, lists, counts, search, export, notes, attachments, history, recycle bin, functions, queries, API | `buildAccessSnapshot`, `subordinateUserIds` |
| Reports, dashboards, home pages | the same, through the records the viewer sees |
| Home pages for managers (`managesRoles`) | with reports in the reporting hierarchy, with roles below otherwise |
| Activities, incentives, "list subordinates only" in user pickers | `subordinateUserIds` |
| Sharing rules and groups for "role and subordinates" | `roleAndBelow` |
| Record sharing (ADR 0054), deal teams | who may share or give access comes from the snapshot; what was given is personal, stays, and does not climb to that person's manager. Related records close when the person who shared loses them through a switch |
| What a user manager may hand out (`rank.ts`) | compares what everybody sees before and after a change, by the chosen tree |
| Whose rights, membership and password a user manager may change | as before a role within reach, and nobody who leads people the user manager does not see |
| Approvals to the manager of the owner, groups as approvers | `managers`; administrators for people without one |
| Workflow recipients that are groups | the approver directory |
| Blueprints: performers that are groups, superiors who may act for the owner | the tree and the snapshot |
| Security policies for "role and subordinates" and groups | `roleAndBelow` |
| Forecasts that are based on roles | a tree of teams, one per manager; see below |
| Motivator targets and games of a role | `roleAndBelow` |
| Sandboxes | a copy takes choice and lines along; adding people later gives them production's managers |

These stay with roles on purpose, because they are about a role and not about who is below somebody:
folders, templates and layouts shared with a role, roles as recipients, territories made from roles,
and which roles a user manager may assign. Records of team modules follow neither hierarchy: their own
profiles replace it (ADR 0046). Only groups that let people into a teamspace use the tree.

## Forecasts

While managers decide, a forecast has one row per manager ("… and team") with the manager and the
direct reports in it, and people outside every team stand below the company. The company row is for
administrators. A manager sees the own team, cannot change the own target or that of the team, and can
change everything below. A finished forecast keeps the hierarchy it ended with; a viewer sees the
groups of it in which they may see everybody.

## Data

Migration 0329: `organizations.people_hierarchy`, `unmanaged_people`, who changed them and when;
`member_access.reports_to` with a reference to the same table that is emptied when the manager leaves.
Migration 0330: the index on it.
No table is new, so isolation, backup, erasure and deletion of an organization cover it already. The
circle check runs under the lock every change of rights takes, so two changes at once cannot close one.

## API

`reports_to` in `member_access`; `settings/hierarchy` (GET, PUT) and `settings/hierarchy/preview`
(POST). PUT needs the `version` the preview answered. Switches are in the audit log under "Hierarchy
Preference", managers under "Users".

## Guesses

- A manager may have a lower role than the report. The reference asks for a higher one, but the
  hierarchy is meant to be independent of roles; the role is shown next to each name.
- While roles decide only administrators set managers, because the comparison of rights cannot show
  what a line will give later. Afterwards user managers can, for people below
  them and with a manager who is below them or themselves.
- With "everybody in a role above", nobody sees their own manager or somebody further up the line
  through the roles.
- The owner of the organization can report to somebody; profile and role of the owner stay fixed.
- Under "role and subordinates" of a role that nobody holds, only the people without a manager in the
  roles below are meant, and only with "everybody in a role above".
- Lines can be prepared before the switch. The reference hides them then, and so does the user page.

## Left

- Approval by the manager's manager (levels), and "manager of the owner" as recipient of a workflow
  or performer of a blueprint: these do not exist by roles either.
- "Reports To" as a field in reports, conditions and templates, and in the invitation.
