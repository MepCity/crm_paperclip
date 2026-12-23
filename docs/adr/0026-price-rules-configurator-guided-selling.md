# ADR 0026 — Price rules, product configurator and guided selling

- Status: Accepted for the experiment
- Depends on: ADR 0016 (product lines), 0017 (access), 0020 (record store), 0022 (price books)
- "Guess" marks what neither the reference application nor its public help pages say.

## Context

Administrators describe how the product lines of quotes, sales orders, purchase orders and invoices
are filled: which price a product gets, which products belong together, and which questions lead to a
product. The rules have to hold for every way a document is written, not only for the form.

## Decision

### 1. Where the rules live

A rule is one entry of kind `cpq_rule` in the record state of its organization (ADR 0020). It is
behind the tenant key and the row-level security of that table, is loaded with the records, and is
read synchronously inside a write. There is no table and no migration of its own.

A rule names its module and its layout. Every module has one layout, so the id is stored and not
compared. Only the built-in product lines are offered; subforms that an organization adds are not.

### 2. One place decides

`lineItemRules` (`records/fixture/line-item-rules.ts`) runs on every write of a document: form,
API, import, mass update, workflow, conversion, clone and merge. The rules run there. The form asks
the service for the same calculation (`POST /crm/v2.2/{module}/actions/preview_lines`), so what it
shows is what will be stored; nothing is calculated a second time in the browser.

Order of the steps: product configurator, price book, price rules, taxes, totals.

### 3. Price rules

- Rules are tried from the top of the list. The **first** rule that fits a line sets it, and only
  its own field: the list price or the discount. The others are not asked.
- A rule fits when its product, the condition of that product and the condition of the document fit.
  A volume price whose ranges do not hold the quantity does not fit (guess), nor does a percentage of
  a product without a unit price (guess).
- Totals and formulas cannot be asked about: a rule would depend on its own result.
- `rate` is a percentage of the product's unit price, or a percentage off the line. `absolute` is the
  price of one unit, or an amount off for one unit, never more than the unit costs.
- `flat`: the range that holds the quantity prices every unit. `slab`: every range prices its own
  units; units outside all ranges cost the unit price (guess). A part of a unit belongs to the range
  of its next whole unit, as in price books.
- A list price from a rule replaces that of a price book, and the book leaves the line. A discount
  is taken off whatever price the line has, a book's too. Taxes come after the discount.

**What a rule may change.** The line remembers the rule that set it (`Price_Rule`).

| Line | Price |
| --- | --- |
| New, or with another product or quantity | The rule decides; what the caller sent is ignored. |
| Stored and otherwise unchanged | Stays, whatever became of the rule since. |
| Stored, and somebody typed another value | The typed value stays and is marked, until the product or the quantity changes. |
| Document changed in something a rule asks about | Priced again, unless the value was typed (guess). |
| No rule fits any more | Back to the unit price, or no discount. |

A changed, switched off or deleted rule therefore never changes a saved document by itself.

**Copies.** A conversion, a clone, and an order or invoice that names its source keep the prices of
the lines they repeat, together with the name of the rule.

### 4. Product configurator

A product rule works on the **first line of each of its products**, as the document is made, as it is
changed, or both. "Any product" means the ones somebody chose, never a line that a rule added.

| Action | What it does |
| --- | --- |
| Mandatory product | Added when the document is saved, with a fixed quantity or one that follows the product (exact, rounded up or down). |
| Suggested product | Offered before saving when it is not in the document. Taking it is up to the user. |
| Excluded product | The two cannot be in one document (our addition). |
| Field update | Quantity and description of the rule's own line. |
| Limits | Units of the product over all its lines (our addition). |

- The rule works when its line is new, or has another product or quantity, or the document changed in
  something the rule asks about. An unchanged line is left alone, so a new, changed or deleted rule
  never changes a saved document by itself, nor stops one from being saved.
- The line remembers its rule and the product it came with (`Product_Rule`). A mandatory line follows
  the quantity of that product and leaves with it, unless another product of the same rule needs it;
  it then belongs to that one (guess). Somebody who takes a mandatory line out gets it back while the
  rule works on changes; with "Create" only it stays out (guess).
- When the user already added a mandatory product, the rule adds it once more, takes over the user's
  line, or adds nothing. The product alone decides what a duplicate is; the reference can also compare
  other fields.
- Exclusions and limits look at the whole document at every change, also beside lines that stay as
  they are. Products that already stood together may stay together, and so may a quantity that does
  not change (guess).
- A free product costs 0 until a price rule sets a price for it.
- Mandatory products may bring others. A rule that would close a circle is refused when it is saved or
  switched on. "Any product" cannot use a formula, as in the reference.
- A product that is deleted or not active is neither added nor suggested (guess).
- A copy keeps the lines of its source. No rule adds them a second time.

Before saving, the form shows what the rules will do and what goes with the products. The browser sends
only the user's own lines; the service works out the rest again. A caller of the API gets the same
result without the question. A line that claims to be a suggestion is checked against the rule.

### 5. Guided selling

A guided flow asks up to 10 questions with up to 18 inputs in all; an input is a field of the product
or of the vendor it names. The form of a document offers the switched-on flows of its module below
the lines. Every answer narrows the active products; the chosen ones become new lines, and price and
product rules then work on them as on any other line.

- Pick lists take several answers, any of which fits; numbers a range with both ends included; text a
  part of the value; yes-or-no fields one of the two. An open question narrows nothing (guess).
- All answers must fit together. At most 100 products are shown, with the number of all of them.
- The search runs with the rights of the person who asks: records and fields they may not see neither
  appear nor narrow anything. The flow itself needs no right beyond filling in the document.
- The reference also reaches a third, related module and lets each person choose the columns of the
  results. Both are left out, as is a filter that the designer sets in advance.

### 6. Money

`records/decimal.ts` calculates in whole numbers of any size; every step rounds once, half away from
zero, to the decimals of the home currency, in which documents are kept. A list price keeps nine
decimals where it is an average of slabs or was entered with them, so that the line total is right to
the cent; every other calculated price is rounded to the currency.

### 7. Rights

`features.priceRules` and `features.productRules` have view, create, edit and delete. Administrators
have all of them, every other profile none until somebody grants it. Profiles stored before these
rights existed are read the same way. Guided flows change how a form is filled in, so they go with
the right to customize modules (guess). The service checks each call; pages and buttons follow.
