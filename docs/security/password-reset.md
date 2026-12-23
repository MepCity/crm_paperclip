# Password reset

Two ways lead to the page `/reset-password`; both links work once, expire after 1 hour and sign the person out on every device.

| Way | Who starts it | How the link travels |
| --- | --- | --- |
| Forgot password | The person, on `/forgot-password` | By e-mail, only while a mail provider is connected |
| Settings > Users > Reset password | An administrator (`admin.userManagement`) | The administrator hands it over |

The rest of this page is about the second way (`packages/core/src/auth/admin-reset.ts`).

## Decisions

- **The administrator never sees or chooses the password.** They get a link, not a form. The present password stays valid until the link is used, so creating a link locks nobody out, including the last administrator.
- **An account that also belongs to another organization is never reset by an administrator.** The password opens every organization of the account, so one administrator would otherwise reach the data of another. The rule counts memberships, not intentions: an organization the person made alone counts too. The refusal says that the account is used elsewhere, not where. Asking every organization for consent was rejected: it is complicated, and the mailed link already serves these people.
- **Nobody resets a person with more rights.** An administrator may reset a fellow administrator. Someone who only holds `userManagement` may not reset an administrator, a person with any administrative right (including view-all and modify-all of a module) they lack, or a person in a role above their own.
- **Nobody resets the owner or themselves.** The owner stands above all administrators. A link for oneself would let anyone at an unlocked screen take the account over for good.
- **An invited person has no membership and an unconfirmed invitation is renewed, not reset.** A removed person has no membership either. For both the answer is "not found". There is no separate disabled state for members.
- **Limits:** 3 links an hour for one person and 10 an hour by one administrator, counted in the database.
- **Everything is checked again when the link is used.** A link is void when the administrator has left or lost the right, when the person has left, joined another organization or risen above the administrator, when a newer link exists, or when the password was changed in another way.
- **Audit log:** creating a link (by the administrator) and using it (by the person) are entries of the area Users, written in the same transaction as the step itself. Neither contains the link.
- **The link is shown once.** Only a SHA-256 hash is stored, in `password_reset_links`. The token travels in the address fragment, so it reaches no server log and no referrer. A handed-over token is unknown to the auth library: `handleAuthRequest` exchanges it after the checks, so no other endpoint can redeem it.

## What remains

- An administrator can open the link instead of handing it over. That cannot be prevented, only seen: the person is signed out, the old password stops working, and the audit log names who created the link.
- Without a mail provider nobody in the application can help the owner, or a person whose account belongs to several organizations. Connect a mail provider for them.
- A person with `userManagement` can already assign profiles, including Administrator, in Settings > Users. The rule about rights above does not close that.
- **Portal users** are not covered. Their invitation is only ever mailed, so without a mail sender there are no active portal users to reset; with one, "send reset" already mails them a link.
