# Managing users without being an administrator

Administrators can give a profile the right to manage users (`admin.userManagement`). Whoever holds only that right could once make anybody, themselves included, an administrator. The rule now is: **nobody hands out more rights than they hold.** Administrators hold every right, so nothing changed for them.

## How it is enforced

`packages/core/src/access/rank.ts` does not list forbidden steps. Every change of rights loads the rights of the whole organization before and after the change, in the same transaction, and compares them for every profile, member and open invitation. When anybody gained a right, a field or a level on somebody's records that the person making the change does not have, the change is rolled back. So a new way to give rights is covered as soon as it goes through `withinOwnRights`, as all writes of `access/admin.ts` and the member functions of `tenancy/index.ts` do. Territories are kept with the records, so `TerritoryService` asks `assertTerritoriesWithin` before it commits. The screens offer only what is allowed, but they decide nothing.

Some things the comparison cannot see, because they matter only later or take rights away:

| Rule for a user manager who is no administrator | Why |
| --- | --- |
| Works with their own role and the roles below it; changes only roles below it | A role nobody is in yet gives nothing today, but would tomorrow |
| Changes no person and no profile with more rights than their own | Taking rights from an administrator is no less wrong than giving them |
| While managers decide (ADR 0056), changes nobody who leads people outside their own reach | The role no longer tells whose records somebody sees; the own manager can have a lower role |
| Changes neither their own profile nor their own role | |
| Changes no group or role so that another security policy holds for them or for somebody with more rights | Policies name groups and roles, and only administrators decide about policies |
| Shares only records of the roles below, or of modules they reach in full | A rule about a role without people gives nothing today |
| Gives people of a territory only what they reach themselves on every record, once its rules change | Which records a rule will find is not known when it is saved |
| Without a choice, their invitations lead to their own role | The usual default is the top role |

An invitation is checked again when it is accepted. Whoever wrote it must still be a member who could give these rights; otherwise an administrator who is about to lose the profile could invite a second address of their own and come back with it. The answer asks the invited person for a new invitation.

The same comparison decides who may reset whose password (`password-reset.md`).

## Who cannot be locked out

- The owner always keeps the Administrator profile and cannot be removed, by anybody.
- The last administrator can neither be removed nor get another profile. Organizations without a stored owner have only this rule. Changes wait for each other on the row of the organization, so two administrators cannot demote each other at the same time.

## What remains

- A person who may make modules chooses which profiles use a new module, their own included. The module is empty and their own work, so this gives nobody anything that exists.
- Documents and views can be shared with a role. Whoever fills a role below their own also fills it for these; administrators decide that when they share with the role.
