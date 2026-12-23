# Security policies

Settings > Security Control > Security Policies (`packages/core/src/security`). Only the Administrator profile sees and changes them: managing users is not enough, because these rules decide who gets in at all. Why it is built this way: [ADR 0037](../adr/0037-security-policies.md).

## How a rule is found

A policy names people (a user, a role, a role with the roles below it, a group) and sets up to four parts: password, two-step sign-in, allowed addresses, sessions. The policies are asked from top to bottom, and **each part comes from the first policy that is for the person and sets it**. The default policy is for everybody and always last. Without a saved policy nothing is checked, so existing organizations notice no change.

An account has one password and one session for all its organizations. Hence:

| Part | Several organizations | When it is checked |
| --- | --- | --- |
| Password | The strictest value of each rule | When a password is chosen, on every way (sign-up by invitation, change, both reset links) |
| Sessions | The strictest value of each rule | With every request |
| Two-step sign-in | Each organization for itself | With every request to that organization; once it is on, it is asked for at every sign-in |
| Allowed addresses | Each organization for itself | With every request to that organization, pages, actions and API alike |

Pages, server actions and API routes all need the context of the organization, and `requireOrgContext` calls `assertEntry`. An API request gets status 403 with the code `address_not_allowed`, `second_factor_required` or `password_change_required`; a page leads to `/account/blocked` or `/account/security`, which need no organization.

## When a rule becomes stricter

- **Password.** A stored hash does not tell whether the password meets a rule, so people who are signed in keep working. A weak password is noticed at the next sign-in, and then has to be changed first. The age counts from the last change; whoever is over the limit is asked at the next click.
- **Two-step sign-in.** Whoever has not set it up is led there with the next click.
- **Addresses and sessions** hold at once, for open sessions too. The time without use counts from the moment the rule was saved at the earliest, so saving it signs nobody out on the spot.
- With too many sessions the oldest ends; a new sign-in is never refused.

"Use" is what a person does. A page asks the server for news by itself, so requests do not count; the page reports clicks and keys once a minute where such a rule exists.

## Codes

- Time-based codes (RFC 6238, SHA-1, 6 digits, 30 seconds, one step of tolerance), which every authenticator app knows. The QR code is drawn in the browser; the key reaches no other service.
- The secret is sealed with the server's key ring (`SECRET_BOX_KEYS`), or with a key derived from `APP_SECRET` when there is none. **When `APP_SECRET` changes without a key ring, everybody has to set the second step up again.**
- A code works once. Five wrong ones close the second step for 15 minutes, counted in the database under a lock on the row, so parallel guesses do not help.
- Ten recovery codes with 80 random bits, stored as hashes, each good for one sign-in, shown once.
- After the right password there is no session yet, only a signed pass for the second step, good for ten minutes and one use.
- Setting up, new recovery codes and switching off need the password, the last two also a code. They go through a route and not a server action, because the development server prints the arguments of actions.
- The audit log says who switched it on or off, never a code or a key. The login history shows wrong codes as failed and refused addresses as blocked.

## Addresses

An address is only believed under `TRUST_PROXY`, and then the last one of `X-Forwarded-For`, the one the proxy itself wrote. Without it the server does not know where people come from, and refuses to store such a rule. **If `TRUST_PROXY` is switched off later, nobody in a limited list gets in**: unknown is not allowed.

No change of the policies is saved that would shut out the person who makes it. Their present address has to be in the list that would hold for them.

## Lost ways in

| Who | Way back |
| --- | --- |
| Lost phone | A recovery code |
| Lost phone and codes | Settings > Users > Turn off two-step sign-in, by somebody who may also reset the password (`password-reset.md`); all sessions of the person end |
| The owner, a person in several organizations, the last administrator | At the server: `DELETE FROM user_second_factors WHERE user_id = (SELECT id FROM users WHERE email = '…');` |
| Everybody, by an address list | At the server: `UPDATE organizations SET security_rules = false WHERE slug = '…';` switches the policies of this organization off until one is saved again. Correct the list first, then save |

The first setup trusts whoever is signed in with the password. An attacker who knows the password of a person without a second step can set up their own; the person then notices that they cannot get in.

The local development account `admin` keeps its published password and is free from password rules. All other parts hold for it.

## What was tried against it

In the browser and by direct requests: a code used a second time; six digits guessed until the lock; the pass of the second step without a code; a request to the API, a page and an action from an address outside the list, and with a forged `X-Forwarded-For` in front of the proxy's own; a policy that would shut out its author, by saving, ordering and deleting; policies of another organization; switching the second step off while it is required; removing it from the owner, from oneself and as a user manager with fewer rights; changes sent from another origin. All were refused; the lasting ones are in `security.int.test.ts`.

## Guessed, because the reference does not show it

The values of the three ready strengths, all limits, that the list starts empty, the wording, and what happens to people already signed in.

## Not built

- Conditions by country, device, weekday or hour, which the reference has as a separate kind of policy.
- Text messages, security keys and the vendor's own app as a second step. "Trust this device" does not exist either: the code is asked for at every sign-in.
- Portal users have their own sign-in and are not covered.
