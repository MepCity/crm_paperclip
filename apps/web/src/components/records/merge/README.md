# Record merge UI

Shared **Find and Merge Duplicates** flow for record detail (criteria, matching
selection, comparison, confirmation). Module-wide deduplication reuses
`MergeComparison` from this folder.

A module offers the flow when its definition has `merge`: leads, contacts,
accounts, deals, vendors and modules an administrator made. Deals are merged
while they are open only. Stage, closing date, probability and expected revenue
stay those of the master; a pipeline taken from another deal brings its
stage, an amount its currency.
Notes, attachments, activities, documents and contact roles move to the master
(a contact once); the stage history, team and splits of the others end.
