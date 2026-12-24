# ADR 0047 — Partners

- Status: Accepted
- Date: 2026-12-24
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md),
  [ADR 0019a](0019a-portal-identity-addendum.md), [ADR 0020](0020-durable-record-store.md)

Companies that sell for the organization: their records, the programs they are in, what they see in
the portal and the deals they register. The screens of the reference were not seen; the vendor's
public help describes them. What it does not say is marked "guess" or "own addition".

## Modules

- Partner Companies, Partner Contacts and Deal Registrations are ordinary modules of the record
  engine. A contact has to belong to a company.
- Leads, Accounts and Deals have two new fields, the partner company and the partner contact. The
  contact has to be one of the company; choosing only a contact fills in its company.
- The state of a registration and what was decided are written by the decision alone. A decided
  registration no longer changes, apart from its owner and tags (guess).
- An organization that already has a field of its own named `Partner_Company` or `Partner_Contact` in
  one of these modules keeps it; the two new fields stay out of that module.
- A record keeps its contact when the contact moves to another company. A deal or an account made
  from it takes over the company only.
- Migration 0286 gives every existing profile the rights on the new modules.

## Programs

At `/settings/partner-programs`, for the new right `admin.managePartners`.

- A program has no tiers, or up to three. A tier has requirements: records of a module that is
  linked to a partner, counted, added up or averaged by a date field, with a lowest and a highest
  value, in a period of a month, a quarter, half a year or a year.
- A partner company is in one program at most (guess).
- A company that takes over another by a merge gets its place in a program, with the tier and its
  date, when it has none itself; of two such places the active one. So the people of the merged
  company keep the portal. A place that is not needed stays with the company in the recycle bin.
- Nothing is stored about how a partner stands; it is worked out from the records when the page
  opens. The page suggests to raise, lower or keep the tier. A person decides, and the history keeps
  who did and why. A period that began before the partner came to its tier is not held against it.
- The reference can also change tiers on its own; that is not offered.

## Portal

Partners use the portal of the organization (one per organization, ADR 0019a), at the same address
and with the same sign-in, tokens and sessions as customers.

- A group belongs to a program or to one tier of it: at most five modules, and every field hidden,
  readable or writable. Customers' groups stay in Settings › Portals under their own right; each
  side neither sees nor changes the logins of the other.
- **A partner's group is not stored with the login.** Every request works it out from the contact,
  its company, the place of that company in a program and the program. An inactive or removed
  partner, an inactive program, a deleted contact or company, and a tier whose group nobody saved
  end the running session with the next request. A new tier changes the modules at once.
- **Whose records a partner sees is not a setting.** `portal-select.ts`, the only way the portal
  reads, demands for a partner that the field in `PARTNER_OWNER_FIELDS` names its company, whatever
  the query asks for; a module without such a field cannot be read. The same check stands inside
  every write. A link to a record of anyone else is empty: its name can be neither read, sorted,
  filtered nor searched.
- A record that is not theirs, one that does not exist and a module that is not open give the same
  404 with the same words.
- Review comments, the account a registration was matched to and the organization's own view of a
  partner (`Partner_Status`) cannot be opened to a portal at all.
- A partner changes the records of its company that its group allows, but of the contacts only its
  own (guess). It creates nothing but registrations.
- A record under a lock or waiting for approval refuses a partner like any member without a right to
  it, also when the person who made the portal is the approver.
- The session answer (`/me`) names the visitor, the portal and the open modules with their fields.
  The name and the settings of the group are not in it.
- An e-mail address signs in once: it cannot belong to a customer and a partner (limit).
- No mail leaves this server yet. The link of an invitation is shown to the person who invites,
  outside production only, as for customers.

## Deal registration

- A registration gets its company and contact from the session, and the owner of the partner company
  as its owner. The answer is the same whether or not the customer is known.
- Conflicts are not stored but looked up when a reviewer opens the registration: the same company
  name, e-mail, phone number or web address in Accounts, Contacts, Deals and other registrations.
  Which of them count is a setting. Matches the reviewer may not open are counted, not named.
- Reviewers are up to twenty chosen people; everybody who manages partners decides as well. They
  need no rights on Accounts or Deals. While nobody is chosen, or nobody of the
  chosen is a member any more, those who manage partners are told.
- Approving makes, in one write, the deal with the partner on it, the account (new, or one the
  reviewer picks) and the new state. The mapping of fields is a setting. An existing account does not
  become the partner's. The deal starts at the first open stage (guess).
- The deal and a new account belong to the owner of the registration; if that person has left, to the
  owner of the partner company, and without that one to the reviewer.
- Rejecting asks for a reason. The partner sees the reason, not the comment.
- A decision names the last change the reviewer saw. If the partner changed the registration since,
  it is refused; of two reviewers at once one is.
- The partner sees the state in the portal. An e-mail with a link, without any content of the
  record, waits in the outbox like the other mails of the portal. Only who can still open the
  registration in the portal gets one.

## Privacy

Partner Contacts and Deal Registrations can be added to the modules of the compliance settings.
Erasing a person also removes their portal login (`compliance_forget`).

## Commissions

Partners earn by the plans of incentives: [ADR 0057](0057-partner-commissions.md).

## Not done

Automatic changes of tiers, badges of a program, a mapping to other modules than
Accounts and Deals, modules and fields of the organization's own in the portal, creating leads in
the portal, files and notes in the portal.
