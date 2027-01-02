# ADR 0022 — Vendors, price books, sales orders and purchase orders

- Status: Proposed (stays on its own branch until the owner decides)
- Supersedes: ADR 0016 section 8 for Sales Orders, Purchase Orders, Vendors and price books; the
  single target of section 7; the fixed tax list of section 4.
- Depends on: ADR 0016 (line items, totals), ADR 0017 (access), ADR 0020 (record store).

## Context

ADR 0016 left these modules out because quoting and invoicing worked without them. The reference
has them, products point to vendors, and an invoice points to a sales order. What was seen in the
reference is in `research/specs/{vendors,price-books,sales-orders,purchase-orders}.md`; everything
marked *assumption* below was not seen.

## Decision

1. **Modules.** The four modules are ordinary fixture modules with an export table, like Quotes.
   List, form, record page, print, import, export, permissions, reports and workflow rules are the
   shared ones. The web side adds one factory (`modules/inventory`) for what the four have in common.
2. **Existing organisations.** Migration 0060 adds the modules to stored profiles and copies the
   access that a profile already has: orders and vendors follow Invoices, price books
   follow Products. Nothing a profile already says is changed. Field-level settings are not copied.
3. **Conversions.** `convertDocument(source, id, target)` replaces the quote-only method, which
   stays as an alias. A quote becomes a sales order or an invoice, a sales order becomes an invoice.
   - The check, the new document and the stock effect are one atomic write. "Once" means that no
     live document points back (`Sales_Orders.Quote_Name`, `Invoices.Sales_Order`); two requests at
     the same time make one document, the other gets a conflict. Deleting the new document allows
     the conversion again. A deleted document comes back from the recycle bin, alone or with its
     parent, only if it is then the only live one of its source;
     documents that were deleted in one operation come back together.
   - A quote that became an order offers no conversion any more, as observed. An invoice has no
     link to a quote, so quote to invoice stays repeatable until an order exists.
   - The user needs to read the source and create the target. The convert tool of a profile is about
     leads only. Amounts, discounts, tax rates and
     prices are taken over as they were agreed.
   - Own fields that both documents have under the same API name and with the same kind of value come
     along, as measured. Calculated, numbered, read-only, unique and file fields and row lists do
     not. A value the new document does not accept stays empty, and so does one that any
     profile could read better in the new document than in the source: what is hidden has to be
     hidden there, what is masked needs a mask there that covers as much. The settings of all
     profiles decide, so it does not matter who converts. Such a value never stops the conversion:
     a link to a deleted record, a choice that does not fit the other values of the new document
     and the values that a broken validation rule reads, also through formulas, are left out. Of
     alternatives in a rule only those that hold count.
   - The standard values follow the same rule about who could read them. Carried in any case is what
     the new document cannot do without: its name, customer, owner, product lines, link to the
     source, the discount, tax and adjustment that make its total, and every field it requires. A
     value held back comes along too when the new document is refused without it, also through a
     choice that depends on it: a conversion does not fail because of who may read what. The conversion of leads follows its mapping alone.
4. **Price books.** A book is Flat or Differential and has ranges of whole quantities that follow
   each other without gap or overlap. Flat prices the whole quantity with one range; Differential
   prices every slice with its own range and the line shows the average. Outside the ranges the list
   price holds. A book that names no products fits every product; one that names some fits only
   those. The meaning of both models and of the links is an *assumption*.
   - A reader who may not see the terms of a book or the list price of the product is offered no book.
    A quote's book that the user may not see is not copied to an order; the agreed price stays.
  - A line stores the book. The service computes its price from the product's current list price
     and ignores the client's; a line whose product, book and quantity did not change keeps the
     price it had. Typing a price removes the book from the line.
5. **Taxes.** Names and rates belong to the organisation and are edited in Settings > Taxes with
   the permission for currencies. A name is the key and cannot be changed; a tax used by a product
   cannot be removed. Sales Tax and Vat are 0 % until the organisation saves its own list, as in
   the reference. A list is stored only by saving it, so an organisation without one never edited
   its rates; before 2026-12-23 such an organisation had Vat at 20 %. Its stored documents keep
   their amounts.
   - Rows store their rates in `Line_Tax`, documents in the internal field `Header_Tax_Rates`. An
     edit or a conversion keeps them, a new document or a clone takes today's.
   - An order that names a quote, and an invoice that names an order, may repeat the taxes of that
     document even after the product lost them, but takes the rates of today.
   - Order of calculation: line discount, line tax, subtotal, document discount, document tax,
     adjustment. That tax follows the discount is an *assumption*, because both rates of the
     reference are 0 %; the totals block lists them in that order on orders.
6. **Stock.** *Quantity in Demand* of a product is the sum of its quantities in the live sales
   orders with status Created or Approved. Measured on 2 January 2027 with one order: created with 2
   gives 2, quantity 7 gives 7, Cancelled 0, Approved 7, Delivered 0, Created and then deleted 0,
   restored 7. *Quantity in Stock* never moved. An *assumption*: an order that begins as Approved
   counts too, one without a status or with a status that the organization added does not.
   - Every commit that changes what open orders ask for sets the sum anew for the products
     concerned, in the same atomic write and through an index of the open orders, whichever way the
     orders changed. Adding differences would be cheaper still, but would keep any wrong number.
   - People can type the field and an import can fill it, as in the reference. Such a value stays
     until an order next changes the demand of that product; what the reference does then was not
     measured. Migration 0384 corrected the stored numbers of products that an order names.
   - The product gets a new Modified Time and an entry in its timeline. Automation is not started
     by it.
   - Another option in the place of a removed status, and the removal of the sample records, change
     orders outside that write. They set the sum in their own commit. As they are no edit of a
     record, the product gets neither a new Modified Time nor an entry in its timeline.

7. **Failed lookups.** When the chosen record or the tax rates cannot be read, the form says so. A
   total that needs an unknown rate stays empty instead of showing an amount without tax.

## Deliberate differences

- Choosing an account on an order fills empty address fields only and keeps typed ones, as on
  quotes. The observation does not say what the reference does with a filled address here. A quote
  or a contact chosen on an order replaces what it brings, blanks included, as observed.
- The State label of a vendor is "State"; the reference shows a shipping label there by mistake.
- Taxes have a settings page. Where the reference edits rates was not found.

## Open

- Stock for purchase orders and invoices, and when an order becomes an invoice: unchanged here.
- The vendor list action that makes purchase orders for products below the reorder level.
- A purchase order opens with a billing address in the reference, probably the company's. The
  company settings hold no address yet, so the form starts empty.
- Recent orders of a product ("last activities" of a line), e-mail to vendors, layout editing.
