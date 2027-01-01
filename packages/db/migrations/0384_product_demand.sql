-- The demand of products was only ever raised by new orders. It becomes what open orders ask for,
-- once for every product that an order names; the record engine keeps it from here on (ADR 0022 §6).
-- A value typed at a product without any order stays.
-- No server stores anything for these organizations until this is through.
SELECT FROM record_store_heads h WHERE EXISTS (
  SELECT FROM record_store_entries o
  WHERE o.organization_id = h.organization_id AND o.module = 'Sales_Orders'
    AND o.kind IN ('record', 'deleted_record')
) FOR UPDATE;
WITH line AS (
  SELECT o.organization_id, l.value -> 'Product_Name' ->> 'id' AS product,
    CASE WHEN o.kind = 'record' AND o.data -> 'fields' ->> 'Status' IN ('Created', 'Approved')
        AND jsonb_typeof(l.value -> 'Quantity') = 'number'
      THEN (l.value ->> 'Quantity')::numeric ELSE 0 END AS quantity
  FROM record_store_entries o
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(o.data -> 'fields' -> 'Ordered_Items') = 'array'
      THEN o.data -> 'fields' -> 'Ordered_Items' ELSE '[]' END) AS l
  WHERE o.module = 'Sales_Orders' AND o.kind IN ('record', 'deleted_record')
), demand AS (
  SELECT organization_id, product, trim_scale(round(sum(quantity), 2)) AS quantity
  FROM line WHERE product IS NOT NULL GROUP BY organization_id, product
), corrected AS (
  UPDATE record_store_entries p
  SET data = jsonb_set(p.data, '{fields,Qty_in_Demand}', to_jsonb(d.quantity)), updated_at = now()
  FROM demand d
  WHERE p.organization_id = d.organization_id AND p.module = 'Products'
    AND p.kind IN ('record', 'deleted_record') AND p.entry_key = d.product
    AND coalesce(nullif(p.data #> '{fields,Qty_in_Demand}', 'null'), '0') <> to_jsonb(d.quantity)
  RETURNING p.organization_id
)
-- A server that holds the organization in memory has to load it again: no commit tells what changed.
UPDATE record_store_heads h SET revision = h.revision + 1, writer = NULL, updated_at = now()
WHERE h.organization_id IN (SELECT organization_id FROM corrected);
