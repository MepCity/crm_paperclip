# ADR 0046 — Team modules

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0025](0025-modules-made-by-administrators.md),
  [ADR 0036](0036-home-pages-teamspaces-segmentation.md)

A module that belongs to a team instead of the whole organization. Whoever makes it adds the people
and gives each of them one of the module's own profiles. What the reference neither showed nor
documents is marked "guess".

## What it is

- A made module (`CustomModule<N>`, ADR 0025) with `team: true`. Its records, fields, layouts and
  deletion are those of every made module. `team_modules` holds its teamspace and the settings of its
  profiles, `team_module_members` one row for each person with their profile.
- It stands in exactly one teamspace and stays there. Another teamspace cannot take its entry, and a
  teamspace that holds team modules cannot be deleted.
- `admin.createTeamModule` in the profile allows making one, in a teamspace the person is in. The
  founder becomes its first administrator.
- Limits: 2,000 people and 5 administrators; at least one administrator always stays.

## Who decides

The module's own profile decides, and nothing else: not the organization profile, the role hierarchy,
the sharing defaults and rules, "view all" rights or territories.

| Profile | Records of others | Own records | Opens the module |
| --- | --- | --- | --- |
| Administrator | all | all | yes, and sets it up |
| Manager | all | all | yes |
| Member | read | change and delete | yes |
| Participant | none | change and delete | yes |
| Requester | none | make and follow in "My Requests" | no |

`buildAccessSnapshot` puts these rights in place of whatever the profile says (`withTeamModules` in
`packages/core/src/access/evaluate.ts`). Every way to a record already asks the snapshot, so there is
one place where team modules differ. To everybody else the module does not exist: lists of modules
leave it out, and its addresses answer 403 or 404 without its name.

- **Administrators of the organization keep full access** to every team module without being a
  member, as the documentation of the reference says. They do not count towards the five.
- Access needs the membership and the teamspace. Whoever leaves either loses the module with the
  next request, its administrator included. The reference lets people stay who leave the teamspace;
  the stricter rule was asked for. Requesters may come from outside the teamspace.
- Every change raises the version of the access rights, so no cached snapshot outlives it.
- Notes and files are off for all profiles until the administrator switches them on.
- A field can be read-only or hidden for each profile except the administrator's.

- Sharing a single record (ADR 0054) and a place in a deal team add nothing in a team module, and its
  records cannot be shared one by one.

## Setting it up

Its administrators do what "module customization" allows elsewhere: fields, layouts, layout and
validation rules, buttons, links, locking, names, profiles, people, hiding and deleting. Rules,
blueprints, approvals, canvas and wizards need the right of the organization **and** the
administrator profile of the module (`configures`, `closedSetups`): a rule could hand the records to
anybody. Notifications and approvals go only to people who open the module.

Imports and exports of a team module are in the history of whoever made them. The right to manage
the data of the organization adds nothing there: only those who administer the module see, load
or undo what others made, and nobody does after leaving the module.

The compliance overview counts and lists the people of a team module for its administrators only.
A global set does not tell others that a team module uses it, but values the module still needs
stay in it. The module's administrators choose the set of a field; making one is a right of the
organization.

Erasing a person still reaches every module, as the law asks; whoever erases without administering
the team module sees the ids of its records instead of their names.

## Requests

A requester has the page "My Requests". It reads with `requestAccess`, a copy of the snapshot that
opens the records they made in that one module. "Made" is `Created_By`, so a request stays visible
to them after somebody else becomes its owner (guess). A foreign id answers like a missing one. The
form leaves out the owner, tags, files, subforms and lookups to modules the person cannot open
(guess); a required field among those is named on the form.

## Not available

Review processes and circuits refuse team modules, as do web forms, portals, cadences, journeys,
scoring rules and assignment thresholds, which name their modules in code. A lookup of an
organization module cannot point to a team module; one of a team module can point to both. Backups
contain team modules and stay with the administrators of the organization.

Account-based marketing and the requirements of partner programs count no records of a team module,
whoever sets them up: their numbers and labels are for everybody with the right to those pages. A
portal session, of a customer or a partner, reaches the modules of ADR 0019a and ADR 0047 alone; a
link to a record of any made module is empty there. Only modules with a fixed name have the list of
connected records.

## What is not told

- A teamspace leaves out the entries of closed team modules, also for the person who manages it.
  Their change keeps those entries where they were, or below everything when the folder is gone.
- A report or dashboard over a closed team module is refused like one over a module that is not
  there, whatever fields it names.
- The audit log names a kiosk, a connected workflow or an incentive plan to nobody outside a team
  module it ever worked with, also not in entries from before.
- The settings of field masks show and change those of a team module only for its administrators.
- E-mail templates of a team module are there for its people only.
- A sandbox and a copied setup have no team modules (ADR 0043).
- The templates of mail merge for a team module, the files made with them and the notice about a
  file go with the place in the module, although a file is kept for a while.
- A teamspace that goes while a module is made in it leaves the module in the ready-made one, with
  its founder as the only person in it.

## Guesses

- The choice of fields while creating, and the seven starts (from scratch and six templates).
- The ready-made teamspace has no folders of its own until it is changed; a module made there before
  that stands below its folders.
- Somebody who takes the place out of the menu does not hide the module: it then stands at the end.
