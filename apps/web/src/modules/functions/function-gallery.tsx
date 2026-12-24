"use client";

import { FUNCTION_CATEGORIES, type FunctionCategory } from "@crm/core/functions/model";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "@/modules/automation-rules/controls";
import { HeaderFilter, PageHead } from "@/modules/automation-rules/list-parts";
import { saveFunctionCode, saveFunctionDetails } from "./actions";
import { GALLERY } from "./gallery";
import type { Result } from "./result";
import { NO_ANSWER, PageTabs, panelClass, Refusal } from "./shared";

/** Ready functions. Using one makes a copy, which belongs to the organization from then on. */
export function FunctionGallery({
  orgSlug,
  taken,
}: {
  orgSlug: string;
  /** API names in use, which a copy must not take again. */
  taken: readonly string[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FunctionCategory | "">("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const wanted = searchKey(query.trim());
  const shown = GALLERY.filter(
    (item) =>
      (!category || item.category === category) &&
      (!wanted ||
        searchKey(
          `${t(`functions.gallery.${item.id}.name`)} ${t(`functions.gallery.${item.id}.about`)}`,
        ).includes(wanted)),
  );
  const use = async (item: (typeof GALLERY)[number]) => {
    setBusy(true);
    const names = new Set(taken.map((name) => name.toLowerCase()));
    let apiName: string = item.apiName;
    for (let count = 2; names.has(apiName.toLowerCase()); count++)
      apiName = `${item.apiName}_${count}`;
    const made = await saveFunctionDetails(orgSlug, {
      name: t(`functions.gallery.${item.id}.name`),
      apiName,
      description: t(`functions.gallery.${item.id}.about`),
      category: item.category,
    }).catch(() => NO_ANSWER);
    const saved = made.ok
      ? await saveFunctionCode(
          orgSlug,
          made.value.id,
          { code: item.code, arguments: [...item.arguments] },
          made.value.revision,
        ).catch(() => NO_ANSWER)
      : made;
    setBusy(false);
    setResult(saved);
    if (made.ok && saved.ok) router.push(`/crm/${orgSlug}/settings/functions/${made.value.id}`);
    // The function is there without its code; its name is taken from now on.
    else if (made.ok) router.refresh();
  };
  return (
    <section aria-label={t("functions.gallery.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="gallery" />
      <PageHead hideTitle title={t("functions.gallery.title")} intro={t("functions.gallery.intro")}>
        <input
          type="search"
          aria-label={t("functions.search")}
          placeholder={t("functions.search")}
          className={controlClass}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </PageHead>
      <Refusal result={result} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.name")}</TableHead>
            <TableHead>
              <HeaderFilter
                label={t("functions.filterCategory")}
                all={t("functions.gallery.places")}
                value={category}
                options={FUNCTION_CATEGORIES.map((id) => ({
                  id,
                  label: t(`functions.categories.${id}`),
                }))}
                onChange={setCategory}
              />
            </TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={3} emptyMessage={t("functions.noMatch")}>
          {shown.map((item) => {
            const name = t(`functions.gallery.${item.id}.name`);
            return (
              <TableRow key={item.id}>
                <TableCell>
                  {name}
                  <span className="block text-sm text-text-muted">
                    {t(`functions.gallery.${item.id}.about`)}
                  </span>
                </TableCell>
                <TableCell>{t(`functions.categories.${item.category}`)}</TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="sm"
                    isDisabled={busy}
                    aria-label={t("functions.gallery.useOf", { name })}
                    onPress={() => void use(item)}
                  >
                    {t("functions.gallery.use")}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
