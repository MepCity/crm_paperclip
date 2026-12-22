# Price Books — functional spec

Source: read-only look at the reference; it held no price books. Saving, picking a book and the record page were not seen.

## 1. List (seen)
- Views: All (default), Unread, Shared by me, Shared with me, All Locked. There is no "My" view. Columns: Price Book Name, Active, Owner.
- Mass transfer, delete and update exist. Related-module filters: notes, products.

## 2. Form (seen)
- Owner, Active (ticked by default) | Price Book Name (required, 120), Pricing Model (-None-, Flat, Differential); Description.
- Pricing Details appears only after Flat or Differential is chosen: rows of From Range, To Range, Discount (%), and Add. Add appends an empty row. Only rows after the first can be removed.

## 3. Rules (assumptions)
- Ranges are whole numbers, both ends included, 0 or more. A gap, an overlap, a reversed range or a discount outside 0–100 is refused at the row that causes it; rows are stored in ascending order.
- Flat: the range of the quantity prices all of it. Differential: each slice has its own discount and the unit price is the average. Example with a list price of 100, 1–10 at 0 % and 11–20 at 50 %: 20 units cost 50 each (flat) or 75 each (differential).
- Outside every range the list price holds. Part of a unit counts to the range of the next whole unit.
- Without a model a book gives no discount and keeps no ranges.

## 4. On a document line
- Seen: once a product is chosen, an icon beside the price opens a window with a search box; it says so when no book is found. The line stores the book.
- Assumption: only active books that fit the product are listed, with their price for the quantity of the line. The price follows the quantity.

## 5. Links
- Seen: a product lists its price books. Assumption: a price book lists its products.
