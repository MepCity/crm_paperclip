# ADR 0057 — Partner commissions

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0045](0045-incentives.md), [ADR 0047](0047-partners.md),
  [ADR 0053](0053-field-masking.md)

Partner companies earn commissions by the plans of ADR 0045. The public help of the reference says
that such a plan has the same seven steps, that it belongs to a partner program and that partner
accounts are its recipients. The rest is marked "guess" or "own addition".

## One engine

- A plan is for people or for partners (`partners` in its configuration) and never changes from one
  to the other. A plan for people is stored and worked out as before.
- Partners are a kind of recipient (`recipient_kind = 'partner'`, the id of the company). The
  calculation, the ledger, approvals, payments, the adjustment window, clawback and currencies are
  those of incentives. No table of amounts was added.
- `Earners` in `partner-directory.ts` is the only thing the two kinds answer differently: who a
  recipient is today, whether it is still followed, and whether it earns by a sale of a day.

## Who earns

- A plan names a program, on all of its tiers or some, or chosen partner companies (own addition: the
  reference picks the companies of a program by hand).
- The partner of a deal is its partner company, which the approval of a registration fills in. A deal
  whose partner was taken off earns nothing for anybody. Other records can name the company themselves or through their deal
  (`Deal_Name.Partner_Company`), so quotes, orders and invoices can earn by their line items.
- **The day of the sale decides.** The place of a company in its program on that day is read from
  the history of the program, not from today. Where it changed on the day itself, the last active
  place counts (guess).

| Case | What happens |
|---|---|
| The tier changes after the sale | Nothing. The tier of the day of the sale pays, also when the run comes later |
| The date of the sale moves into another tier | The plan of the one tier takes back what that of the other pays |
| The deal goes to another partner | As with a new owner in ADR 0045: the commission moves inside the window; one that is settled stays, and the second partner earns nothing, also when it had the deal before or by a quota |
| The deal behind a document is deleted | The document still earns, also once the deal is removed for good |
| The partner leaves the program or becomes inactive | No new sales. Sales of earlier days are still balanced and taken back (guess) |
| A chosen company leaves the plan | What it has stays as it is, as for people |
| The program is inactive | No new commissions; those there are balanced. Once it is active again the sales in between earn (guess) |
| The program is to be deleted | Refused once a plan that names it has started; it can be made inactive |
| Companies are merged | The commissions of the merged ones belong to the one that stays, without a new amount. If both had one for the same sale or period, one of them carries it and the other goes to zero. A sale that a commission shows to be of a merged company keeps the place that company had, so the plans of the other one do not pay for it. A sale without a commission counts for the one that stays (limit) |
| A merged company is restored | It is a company of its own again, also when it is deleted later |
| The company is deleted | What it earned stays payable; nothing is added or taken back (guess) |
| The deal is lost or deleted | The clawback of the plan |
| Two plans match a deal | Both pay. The start of the second one of the same type warns first, as for people and as in the reference. Plans for different tiers of a program do not overlap, and a plan for people never overlaps with one for partners |

- A chosen company that is in no program earns. One whose place that day was inactive does not
  (guess).
- A quota has one target for every partner; forecasts have targets of people only.

## Rights

- `managePartners` covers plans, payouts and lists of partners, and `manageIncentives` those of
  people. Neither opens the other; a plan of the other kind is "not found".
- An approver sees and decides what waits for them and has no list of the rest. They see the name of
  the partner, under the masks of ADR 0053.
- The area is `/partner-commissions`, in the menu of the app PRM (ADR 0059) for who manages partners
  or approves.

## The portal

`GET /api/portal/<slug>/commissions` and a page of its own, for partner contacts. The company is
taken from the contact at every request, together with the companies merged into it.

- Shown: the day, what was sold, the amount, whether it is approved, and the payouts with their day,
  with totals in the home currency.
- What was sold is named only if the portal shows the partner that deal, registration or lead.
- Never sent: the name, code or rules of a plan, the base and the rate, targets, a quota that still
  runs, approvers, comments, notes, and anything of another partner.
- The entry is in the menu once the company has a commission (own addition).

## Storage

Migration 0333 adds the tier itself to the history of a program (it had only its name) and
`partner_company_merges`: which company took over which. It holds two record ids, no names, so the
erasure of a person has nothing to do in it. It belongs to the data of an organization, not to its
configuration, and is part of a full backup. Merges from before this migration are not known.

## Not built

Recipients picked from a program one by one, approvers or a schedule beyond those of ADR 0045,
statements as a file and mail for the partner, tax and invoices for payouts.
