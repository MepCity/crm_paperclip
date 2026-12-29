# ADR 0034 — Code of administrators in the browser: client scripts, static resources, widgets

- Status: Accepted
- Date: 2026-12-23
- Depends on: [ADR 0017](0017-profiles-roles-sharing.md), [ADR 0032](0032-functions-and-schedules.md)

## Context

An administrator writes code that runs in the browser of other people who are signed in. The author
is trusted to administer one CRM, not to act as somebody else. A copied snippet, a library with a
hole or a stolen administrator session must not turn into the session of everybody who opens a
form. A mistake must not take the form away from the person who fills it in.

Three things are asked for: scripts without a face that react to a form, a record page or a list;
files with code those scripts share; and widgets, which are small pages of their own.

## How a script could run

| | A. Worker inside a sandboxed frame | B. The frame alone | C. The engine of ADR 0032 in the browser |
| --- | --- | --- | --- |
| Reach | No page, no cookies, no storage, no network: opaque origin, a policy of its own, and the names removed | The same, but it has a document and could draw or navigate | Nothing but what we put in |
| Endless loop | Own thread; ended from outside | Blocks the whole tab where the browser keeps the frame in the same process | Ended by the engine's own check |
| Memory | Limit of the browser per worker | Limit of the tab | Exact limit |
| Cost | Nothing to load | Nothing to load | About 1 MB per page, 20 to 50 times slower, a second build of the engine |

B fails on the endless loop. C gives an exact memory limit, for a price every page with a script
pays. **A is chosen for scripts.** Widgets need a document, so they get B, visibly: they are a box
on the page and no form waits for them.

## The walls around a script

1. **Names.** Before the script starts, the worker loses everything that is not part of the
   JavaScript language: `fetch`, `WebSocket`, `Worker`, `postMessage`, `importScripts`, timers,
   storage. There is no document in a worker at all.
2. **Policy.** The frame carries `default-src 'none'`, and a worker inherits it: a request that got
   past the first wall is refused by the browser.
3. **Origin.** The frame has `sandbox="allow-scripts"` and nothing else. Its origin is opaque, so
   cookies, storage and the page around it belong to somebody else. The server also refuses every
   change that does not come from our own origin.
4. **The page.** It treats the worker as hostile. There is one private channel. Every message is a
   text whose length, shape and number are checked; one that does not fit ends the script.

The frame is made from text by our own page, so no response of the application gets a weaker policy.
Because such a frame inherits the policy of the page, a stricter page policy later on must keep room
for it.

## What a script may ask for

- **The form.** It gets the fields the person sees, with their values, once per event. Fields hidden
  by permissions, a layout rule or the form itself are not in it. It answers with changes: set, hide,
  require, lock, mark with an error, show a message, stop.
- **It can only tighten.** Showing, unlocking or making optional takes back what the same script did
  before. A read-only field stays read-only and refuses values. Values are checked against the type
  of the field, and once more by the server when the record is saved.
- **Records** go through the server as the person who looks: the gate of ADR 0032 over the ordinary
  record service. There is no delete and no web request.
- **Text** is shown as text, with the name of the script, never as HTML.

A script is a help for whoever fills in the form, **not a control**: people can switch JavaScript off
or call the interface directly. Rules that must hold belong into validation rules and permissions.

**An argument is taken as it is or not at all**, by the interface of a script and of a widget. It is
never turned into something else that fits: a missing value, `NaN`, a function, a list where a record
belongs, one argument too many or a text that is too long refuse the call with `invalid_request`
before anything is written, shown or opened. Records and values are plain data: texts, finite
numbers, `true`, `false`, `null`, valid dates, and lists and objects of these. `undefined` is none
of them, also inside an object, as JSON would leave it out without a word. Only a reason for
`page.stop` that is no text does not end in an error, because the save would go on then: it stops
the save with a sentence of ours.

## When a script fails

| Limit | Value |
| --- | --- |
| Time for one event, a question to the person not counted | 10 s |
| Messages in 10 s; size of one | 200; 256 KB |
| Changes, record requests, questions per event | 500, 50, 5 |
| Record requests of one person per minute, checked by the server | 120 |
| Code; static resources per script | 100 KB; 5 |

- A script that is too slow or breaks the interface is ended for this page, and everything it hid,
  locked or required is taken back.
- An error in the code ends only that event.
- **Saving goes on** in every one of these cases; a save is stopped only by a script that says so.
- A field a script hid or locked comes back when it has an error, so nobody is stuck.
- The person reads which script failed and that the form works without it. The administrator finds
  the last failure in the list of scripts.
- The script's own changes start no events, so two scripts cannot chase each other.
- What somebody typed after an event began is not overwritten by its answer.

## Static resources

Script files that client scripts share. Only `.js` files, UTF-8 text, 5 MB each, 200 per
organization. They are read by our page and handed to the worker. Opened by address they are a
download of type `text/plain` with `nosniff` and a sandbox policy: no page of ours can load one as a
script. They have no public address.

## Widgets

A widget is a page: files packed as a zip, or an address of somebody else.

**The archive.** Read in memory and never unpacked to disk. Refused as a whole: names that lead
outside, absolute names, backslashes, control characters, links and other special files, encrypted
entries, two names that differ by case only, unknown types, more than 500 files, more than 25 MB
packed or 50 MB unpacked. What a file unpacks to is counted while it is inflated; the sizes the
archive claims are not believed.

**Files of a widget** are served under an address with a key in it, because a frame without an
origin sends no cookies. The key is signed, names the session, the widget and its version, and ends
after an hour. Every request looks up again whether that session is alive, the person is a member,
the widget is on and the master switch is on. The
session rules and allowed addresses of ADR 0037 hold here as for every other page. Signing out closes the address.

Each response carries `Content-Security-Policy: sandbox allow-scripts allow-forms allow-downloads` with the widget's
own folder and the few lines of the interface as the only sources. So a widget page has no origin even when somebody opens its address in
a tab of its own, and it reaches no other address of ours. Hosts outside must be listed by the
administrator per widget; the list is empty at first. A widget may save files it makes on the
computer of the person (`allow-downloads`); a download from another address is refused like every
other move of its frame. The frame stands in a page of ours without
scripts, whose policy lets it move within the widget's folder only (see "Open").

**An outside address** is shown as in a web tab: with its own origin, which is not ours. On our own
host name it loses that as well, and an address of this CRM is refused. The dialog says that whoever
runs the site can read what the people who open the widget can read.

**The interface** is one channel, handed over once when the frame has loaded. A frame that goes to
another page loses it. A widget can read what it is shown on, ask for records as above, add and read
files, open the compose window, ask for its height, show a message and close its window. The same limits apply, and
twenty requests may wait at once; breaking the rules closes the channel and the page shows why.

| Call | Does |
| --- | --- |
| `await crm.page` | what the widget is shown on |
| `crm.get`, `crm.search`, `crm.create`, `crm.update` | records, as above |
| `crm.update(module, id, values, record)`, `crm.update(module, id, values, null)` | the same, measured by `record`, or by values of it, instead of what the page remembers; written over whatever is there (see "Two people at once") |
| `crm.attachFile(module, id, file)` | adds a file to the attachments of a record; gives `{ id, name, size }` |
| `crm.uploadFile(module, field, file)` | uploads a file for a file or image field; gives what `create` and `update` take in its list |
| `crm.getFile(module, id, fileId)` | a `File`: one that a field of the record holds, or one of its attachments |
| `crm.composeEmail({ to, subject, text, files })` | opens the compose window of the record page, filled in (see "E-mail") |
| `crm.message(text, tone)`, `crm.resize(height)` | a message on the page, of up to 1,000 characters, as `info`, `success`, `warning` or `danger`; the height of the frame in pixels |
| `crm.close(changed)` | closes the window; `true` makes the page read its records again |

What is refused rejects with a `CrmError`: a sentence in the language of the person, a `code` and,
where there are any, `fields`. A wrong argument, such as a missing id or a name that is too long,
refuses that one call; the channel stays open.

**Two people at once.** An `update` tells the server what the code started from, and the server
compares as for our own forms: rows of line items and subforms that others changed, added or deleted
stay so, and a field or row both changed is refused with `record_changed`. The page works out what
the code started from, for each widget and each script, by one rule:

> A value is measured by what its reading held, or by what the code itself has made of that since. A
> change of somebody else ends this, whether or not the code has been told of it.

- *Its reading*, for a list of objects (rows, files, linked records, participants), is the one the
  list came from. Every object of a list that `get`, `search`, `create` and `update` give has a key
  `$read` that names it, whether or not it has an id. It goes along when the code copies, sorts or
  changes an object, so an old copy is measured as an old copy, and the answer of the last `update`
  as that. The server never gets the key. In a field of another record it means nothing.
- For a single value it is the last answer the code had when it called `update`.
- Only rows of line items and subforms are compared one by one. Every other list is one value, and it
  is the same value in every form: linked records with their names or as ids alone, an empty list or
  `null`, files, images, links and choices in any order. What is equal is decided by one function,
  for the page and the server; the answer of the server names the type of each list for that.
- *What the code has made of it* is what the server says the write really changed. A value that
  somebody else had changed to the same is theirs.
- Objects made anew, without `$read`, lists of plain values and ids, and values made of several parts,
  such as a repetition, can come from any reading. They are
  measured while the page knows of one state only. Once it was told of a change by somebody else, a
  row or list that differs from the server is refused, until the code says what it saw.
- `crm.update(module, id, values, record)` says so: the values are measured by `record`. Only what is
  compared for `values` is sent, so a large record can be named for a small change. A value it names
  stands by itself and is not completed from another reading, also one half of a discount. A field
  `record` lacks is treated as without it. One with another id is refused, and so is an object that
  has neither an id nor any of the values. `null` in its place writes over whatever is there.
- A field the code never read is written as it is.
- What the server works out (numbers of rows, totals, formulas) is nobody's change. The amount and the
  percentage of a discount are one value. Where only one of them was read, or was read last, that one is compared.

Two updates at once of one record are sent one after the other. Neither knows what the other did, so
different rows are both kept, and one row changed by both is refused the second time. What is read
beside an update may be from before or after it, so its lists are measured by what the page knew when
the question was sent.

The page remembers 1,000 records or about 8 million characters, and the oldest go first. An item of
a list that is older than that is refused if it differs from the server; anything else counts as
never read. We chose this over keeping every version on the server: that would be a second store as
large as the records, and it still could not tell which of the versions an old list came from.

**Files.** `update` replaces the value of a field, so a widget that adds a file names the ones that
are there as well:

```js
const record = await crm.get("Leads", id);
const added = await crm.uploadFile("Leads", "Papers", file);
await crm.update("Leads", id, { Papers: [...record.Papers ?? [], added] });
```

If somebody else changed the field in between, the call is refused, and the widget reads the record
and tries again.

More files than the field takes are refused, and the field stays as it was. When the limit of a
field is lowered below what it holds, the files may stay or go, but no new one joins them. An
uploaded file that no record names within a day is deleted, like one of a form that was never saved.

A file goes into a field only if the person uploaded it and no record holds it yet, or if they may
see a field that holds it: for a file of the record itself, or of the one it is copied, merged or
converted from, that field; for an upload of their own, any. This is checked wherever files are
named, by a form, the API, an import or code. A file in a field they may not see is answered as one
that does not exist. What the server itself carries from a lead to the records it is converted into
is no such naming: an administrator chose the pairs of fields, and the server fills them with the
rights of the system (ADR 0017), also from a field the person may not see. A file goes along there
like any other value, and whoever may see the target field sees it.

The bytes come beside the text of a message as an `ArrayBuffer` that changes hands. The frame still
has no network, origin or cookies: our page sends the file on. The server does it with the same
services as an upload by hand, with the rights of the person, the rules for types and content, the
storage and the history, and reads as for every other way out to somebody else's code (ADR 0042).

| Limit of files | Value |
| --- | --- |
| One file, sent or read; above it the call is refused, by the server before it opens the file and by the page while the bytes come | 20 MB |
| Bytes a widget sends in 10 s; above it the channel closes | 100 MB |
| Bytes of files read and not handed over yet; above it the call is refused | 100 MB |
| Files of one person per minute, checked by the server | 30 |

**E-mail.** A widget cannot send. `composeEmail` opens the ordinary compose window over the record
page, and the person reads, changes and sends the message, or closes it. The sender policy, the
right of the profile, the setting for sending, the trial address, drafts and the outbox are
therefore the ones that hold for every message, and the server asks all of them again on Send.

- All four parts are optional. `to` is one address or a list; without it the window has the
  recipient it always has for that record. A name beside an address is dropped, because it could
  pretend to be somebody else. `text` is plain text: markup is shown as written, and hidden
  characters are removed. `files` are `File` objects of the types a person may attach; the server
  looks into them as for a file attached by hand.
- The call answers when the window is open, or rejects with a `code` and a sentence for the person:
  `mail_sending_closed`, `permission_denied`, `record_locked`, `mail_not_connected`, `not_here`,
  `busy` (a window is open), `click_needed`, `file_too_large`, `validation` or `invalid_request`.
  Nothing is stored then.
- It opens only for a card or a button on the page of a record, not for a widget in a form or a
  wizard that is open over that page, and only within a few seconds of a click or key of the person.
  Right, lock and sending are looked at once more right before. A browser that cannot tell is left with the rule of one window at a time.
- The widget learns from an answer whether the person can write from here at all. It does not learn
  the sender, the trial address, what the person changed, or whether the message was sent. We could
  tell the last, but it is the person's own act, and the history of the record has it.
- One message: 30 files, 20 MB together, 50,000 characters of text, 998 of the subject and 100
  recipients.

**Places.** A widget has one type: web tab, card on the record page, button on the record page, or
card on the home page. The two on the record page name their module. A widget a web tab shows cannot
be deleted or change its type.

## Who, versions, one switch

Only people with the administrator profile see and change any of this. Every change is a new version
and is in the audit log, without the code. Restoring makes a new version too. Deleting something
still in use is refused.

One switch for the organization turns scripts and widgets off together. The server obeys it as well:
code already open in a browser gets no more answers.

Code is readable for everybody it runs for. Secrets do not belong in it; the editor says so.

## Files in the database

Resources and widget files are rows, not files in the document store: that store refuses script and
page types on purpose, and small files with row security, one transaction and one backup are worth
more here. Ten versions are kept of a resource, five of a widget.

## Open

- A widget or script can show what the person sees and a widget with a listed host can send it there.
- **What a widget without a listed host can still carry out.** Its own policy does not limit where it
  moves its frame. The policy of the page around it does (`frame-src`, tried in Chrome and Firefox),
  so a packed widget stands in a small page of ours that allows the widget's folder and `blob:` only
  (Firefox needs the latter to save a file; a page made that way inherits the widget's limits). Three
  ways stay, for which browsers offer no policy: the browser may look up or connect to the *name* of a
  refused address, WebRTC connects past `connect-src`, and a link in the widget that the person opens
  with Alt or Cmd held down or with the middle button leaves the frame, so a new tab or a download
  can go to an outside address that carries what the widget read. So whoever installs a widget must
  trust its author with the records of whoever opens it, and the dialog says so. A script has no
  such way.
- A script can use much memory for up to 10 s. Current browsers end the worker; an older one may
  close the tab.
