"use client";

import { formatQuantity } from "@crm/core/format";
import type { FieldValue } from "@crm/core/records";
import { MAX_LINE_ITEMS } from "@crm/core/records/line-items";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleCreatePath, moduleListDefaultPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import type { ReorderVendor } from "./vendors";

/** Choose a vendor, tick its products below the reorder level, go on in the purchase order form. */
export function ReorderScreen({
  orgSlug,
  module,
  vendors,
}: {
  orgSlug: string;
  module: string;
  vendors: readonly ReorderVendor[];
}) {
  const t = useUiTranslations();
  const { language } = useMetadataDisplayAdapter();
  const format = useFormat();
  const router = useRouter();
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const vendor = vendors.find(({ id }) => id === vendorId);
  const products = vendor?.products ?? [];
  const chosen = products.filter(({ id }) => ticked.includes(id));
  const tooMany = chosen.length > MAX_LINE_ITEMS;

  function generate() {
    if (!vendor) return;
    const lines = chosen.map(({ id, name, quantity, price }) => ({
      Product_Name: { module: "Products", id, name },
      Quantity: quantity,
      List_Price: price,
    }));
    writeRecordCreatePrefill(orgSlug, {
      module: "Purchase_Orders",
      fields: {
        Vendor_Name: { module: "Vendors", id: vendor.id, name: vendor.name },
        Purchase_Items: lines as unknown as FieldValue,
      },
    });
    router.push(moduleCreatePath(orgSlug, "Purchase_Orders"));
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-auto bg-bg p-6 text-text">
      <div className="flex items-center gap-3">
        <Link href={moduleListDefaultPath(orgSlug, module)} aria-label={t("common.actions.back")}>
          <Icons.arrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <h1 className="text-xl font-bold text-text-strong">
          {t("records.chrome.reorderPurchase")}
        </h1>
      </div>
      {vendors.length === 0 ? (
        <p className="border-y border-border py-6 text-center text-md text-text-muted">
          {t("records.reorder.empty")}
        </p>
      ) : (
        <>
          <div className="w-80 max-w-full">
            <Select
              label={t("metadata.fields.Vendor_Name")}
              placeholder={t("records.reorder.chooseVendor")}
              items={[...vendors].sort((a, b) => a.name.localeCompare(b.name, language))}
              value={vendorId}
              onChange={(key) => {
                setVendorId(String(key));
                setTicked([]);
              }}
            >
              {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
            </Select>
          </div>
          {vendor ? (
            <div className="overflow-x-auto rounded-md border border-panel-border bg-surface">
              <table className="w-full text-left text-md">
                <thead className="text-text-strong">
                  <tr className="border-b border-panel-border">
                    <th className="w-10 px-3 py-2">
                      <Checkbox
                        hideLabel
                        label={t("records.list.selectAllRows")}
                        isSelected={chosen.length === products.length}
                        onChange={(all) => setTicked(all ? products.map(({ id }) => id) : [])}
                      />
                    </th>
                    <th className="px-3 py-2 font-normal">{t("metadata.fields.Product_Name")}</th>
                    <th className="px-3 py-2 font-normal">{t("metadata.fields.Product_Code")}</th>
                    <th className="px-3 py-2 text-right font-normal">
                      {t("metadata.fields.Quantity_in_Stock")}
                    </th>
                    <th className="px-3 py-2 text-right font-normal">
                      {t("metadata.fields.Reorder_Level")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => (
                    <tr key={product.id} className="border-b border-b-row-separator">
                      <td className="px-3 py-2">
                        <Checkbox
                          hideLabel
                          label={t("records.list.selectRow", { text: product.name })}
                          isSelected={ticked.includes(product.id)}
                          onChange={(on) =>
                            setTicked(
                              on
                                ? [...ticked, product.id]
                                : ticked.filter((id) => id !== product.id),
                            )
                          }
                        />
                      </td>
                      <td className="px-3 py-2">{product.name}</td>
                      <td className="px-3 py-2">{product.code}</td>
                      <td className="px-3 py-2 text-right">
                        {formatQuantity(product.stock, format)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatQuantity(product.level, format)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {tooMany ? (
            <p role="alert" className="text-danger">
              {t("records.reorder.tooMany", { max: MAX_LINE_ITEMS })}
            </p>
          ) : null}
          <div>
            <Button isDisabled={chosen.length === 0 || tooMany} onPress={generate}>
              {t("records.reorder.generate")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
