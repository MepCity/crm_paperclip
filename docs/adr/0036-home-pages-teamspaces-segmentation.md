# ADR 0036 — Home pages, teamspaces and segmentation

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0013](0013-automation-rule-engine.md), [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0020](0020-durable-record-store.md)

Three settings that arrange what people see. None of them gives anybody a right. What the reference
neither showed nor documents is marked "guess".

## An audience

Home pages and teamspaces are shared with the same four kinds: people, groups, roles and profiles
(`@crm/core/audience`). Somebody is in it by any one of them. Subjects that no longer exist are
dropped when the page or teamspace is saved.

## Home pages

- Tables `home_pages` (made pages, and the manager page once it is changed) and `home_page_users`
  (each person's choice and own page). The ready-made pages are code, so an organization that
  changed nothing has no rows.
- A page holds references, never results. `POST home_components` works out each component with the
  record service of the person who looks: their record access, hidden fields, and the visibility of
  the dashboard, view or report. A component they may not open says so; the others still load.
- Limits: 20 components a page, 5 pages for a role or profile, switched-off ones included.
- The page opened last is the default. Before that it is the first page shared with the person, else
  the manager's page for people with roles below them, else their own page.
- The setup introduction is in front of no page: `HOME_INTRODUCTION` in `home-pages/model.ts` is off.
- Everybody orders the classic page for themselves (`classic_order`) and finds the list of open
  activities as they left it (`activities`); both are columns of `home_page_users`. A third one,
  `lists`, keeps what the person chose for each list by page and component: columns, their widths,
  records per page, wrapped or cut text and, for the task list of the classic page, its view.
- The logo of the company stands before the greeting. It is a PNG, JPEG, GIF or WebP picture of at
  most 1 MB and 4096 × 4096 pixels in `organization_logos`. `picture-clean.ts` reads it to its end
  and stores it without camera data, texts and whatever follows the picture; SVG is refused because
  it can hold scripts. Browsers ask again for every use, so it is gone after signing out. People who may manage users change it in the company details; every member reads it
  at `GET org/logo`.
- The numbers and charts of the ready-made pages are `managerHome` in `modules/analytics/ready-made.ts`; no
  dashboard shows them. Adding to a shared page opens its editor in the settings; its order can be
  changed on the page itself by people who may customize home pages.

## Teamspaces

- Tables `teamspaces` and `teamspace_users` (the one each person has open). An item is the id of a
  menu entry: a page, a module or a web tab. The pinned links above are in no teamspace.
- The menu is built from what the person may open; the teamspace then only orders it. An entry
  without the right stays out, and a module outside the open teamspace still answers by its address
  and in the API as before. Only a team module depends on its teamspace
  ([ADR 0046](0046-team-modules.md)).
- The ready-made teamspace has no row until somebody changes it, so every menu stays as it was. Its
  row remembers the entries known at that time: later modules and web tabs join it by themselves.
- `admin.manageTeamspace` (off except for administrators) manages all. The administrator of a
  teamspace, any member, changes and deletes only that one. Limits: 25 teamspaces, 50 folders each.
- Guesses: the ready-made one is open to everybody and cannot be deleted; the switcher appears with
  the second teamspace; a module can be in a teamspace once; an icon is one or two letters.

## Segmentation

RFM: every record of a module gets scores for how lately, how often and for how much records of
another module name it, and a label for the combination. Administrators only.

- Definitions are entries of kind `segmentation` in the record store. A result is a hidden value
  (`$segment`) in the record, read as the read-only fields `Segment__s`, `Recency_Score__s`,
  `Frequency_Score__s` and `Monetary_Score__s`. Views, filters, sorting, reports and field
  permissions treat them like other fields. The label is looked up while reading, so a new name or
  range needs no count.
- A count reads one moment of the store in small parts and stores the outcome 500 records at a time,
  each a commit of its own, with a pause after each. It never blocks other requests for long. A
  restart starts an unfinished count again; records that are already right are not written.
- It runs when a segmentation is published, when something that decides about scores is saved, on
  request, and 24 hours after the last start. Between counts the scores stay as they were.
- One segmentation is published at a time; publishing another unpublishes it. Unpublishing or
  deleting hides the fields' values at once. At most 5 published or unpublished ones and 20 drafts.

How values count:

| Case | Result |
| --- | --- |
| No counted record, or none with a date | No scores and no segment (guess) |
| Counted record without a date | Counts for frequency and money, not for recency (guess) |
| Date in the future | As good as today (guess) |
| Empty amount | Adds nothing |
| Negative amount | Is subtracted; the total can be negative and then ranks last (guess) |
| Another currency | Converted at the rate kept in the record |
| Frequency by a field, field empty | No scores (guess) |
| Records in the recycle bin | Not counted; a deletion shows with the next count |
| Automatic method | Order from best to worst in as many equal parts as there are scores |
| Equal values | The same, better score, so one part can be larger (guess) |
| No label fits, or several do | Scores without a label; the first label in the list (guess) |
| Another scale or method | Former scores are hidden until the new count |

- A count includes records whatever the sharing rules, as a score must mean the same for everybody.
  Total, last date and number on a record page therefore appear only to a reader who may see the
  counted module, its three fields and every record behind the numbers; others see label and scores.
- Conditions may not use formulas, rollups, scores or segments, as for scoring rules, and scoring
  rules may not use segments: they change without a write to the record.

## Left out

Widgets, agents and signals as home page components; teamspaces of a module as a sharing setting;
the reference's limit of 10 publishes a day; notifications about changed segments.
