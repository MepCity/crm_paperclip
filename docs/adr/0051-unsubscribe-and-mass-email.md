# ADR 0051 — Unsubscribe links and mass e-mail

- Status: accepted
- Date: 2026-12-24
- Scope: Settings › Email › Unsubscribe Link, the public unsubscribe page, the opt-out rule for every message, and mass e-mail from lists of leads, contacts, cases and custom modules. No mail provider is connected (ADR 0009), so everything up to the sender is real and nothing leaves the application.

## Decision

1. **The opt-out belongs to an address, not to one record.** `mail_opt_outs` keeps a hash of the address. The mark "Email Opt Out" is set on every record that has the address, with its mode and time; setting or clearing the mark by hand does the same for all of them. The outbox refuses such an address when a message is written and again just before it is sent, on every way of sending. Addresses of the organization's own members are exempt, so notices still arrive; a mass e-mail leaves them out like everybody else.
2. **The link carries everything.** Its token is sealed with a key of the application (AES-GCM) and holds the organization, the link and the address. Nothing is stored per message, it cannot be guessed or read, and it does not expire. It is written into the message at the moment of sending, because it belongs to one recipient. **A message to several people (To, Cc and Bcc together) carries no link and no one-click header**: whoever used them would opt somebody else out. The compose window says so before it sends or schedules and offers to remove the link or to send one message to each recipient, all of them or none; the API refuses until the request says `separately`. What reaches the sender without that question, such as a message scheduled earlier or one that automation wrote from a template, loses its link there; that is simpler than splitting a message that a rule wrote.
3. **Opening a link changes nothing.** Mail scanners open links. The page asks, and only its button (POST) opts out. The header `List-Unsubscribe-Post` gives mail programs their one click. The page shows neither address nor record, answers alike for every invalid token, and is rate limited. A page of the organization's own gets the token as `?unsubscribe=` and posts it back with the offered form; pages and redirect targets must be complete web addresses, without a user name and of no other kind (`javascript:` and the like).
4. **A deleted link still works.** Messages out there keep naming it; they get the ready page.
5. **A mass e-mail is one row, its recipients are rows, its messages are ordinary outbox messages.** The worker settles one recipient per transaction: lock the mass e-mail, check that the recipient still waits, count the message for the day, write it to the outbox, mark the recipient. A crash leaves all of that or none, so it goes on where it stopped and never writes twice. The outbox already guarantees that a message is handed over at most once.
6. **It runs as its creator, now.** Membership, the profile's Mass Email right, the mail account, the template and the list are read again when it starts; all but the list again before every 25 messages, and each record then too. What is missing stops it with a reason that the creator reads; they can start it again.
7. **Limits**: 1,000 messages per organization and day in its own time zone, counted when a message is written; ten scheduled per module; 5,000 records each. The count of the organization is locked while a message is counted, so simultaneous senders share one limit. A day that has begun keeps its end when the time zone changes, and the next one lasts until the first midnight that is at least 23 hours later, so moving the zone back and forth gives no second limit. What exceeds it is not sent and is shown as such.
8. **A template without an unsubscribe link gets the ready one at its end.**
9. **Results** come from the outbox at the moment they are read. A reader sees names only of records they may see. Erasing a person empties the record of the recipient row; the numbers stay.

## Guesses

The public documentation of the reference leaves these open: whether a mass e-mail without a link is refused (here one is added), what happens beyond the daily limit (here the rest is left out), and what a message to several people does with the link (here it has none).

## Consequences

- Records with the same address, whatever the case and the spaces around it, get one message together: the first of them. The others are counted and listed as "Same address as another record". Another mass e-mail reaches the address again.
- A rule or an import that clears the mark does not take the address off the list; only a person who clears it on a record does.
- Editing the template or the recipients of a planned mass e-mail, follow-up mails and statistics of opened or clicked mails are not part of this.
- While sending is limited to a test address (ADR 0009), every other address is left out as "only the test address may be written to". While it is closed, no mass e-mail can be created or started, and closing it stops those on their way.
