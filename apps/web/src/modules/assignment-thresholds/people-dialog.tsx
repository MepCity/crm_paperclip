"use client";

import { searchKey } from "@crm/core/text";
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
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "@/modules/automation-rules/controls";
import type { Person } from "./people";

/** Only members of the organization are offered, so everybody listed is active. */
export function PeopleDialog({
  people,
  value,
  onChoose,
  onClose,
}: {
  people: readonly Person[];
  value: readonly string[];
  onChoose: (ids: string[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [chosen, setChosen] = useState<readonly string[]>(value);
  const [query, setQuery] = useState("");
  const shown = people.filter(({ name, email, role }) =>
    searchKey(`${name} ${email ?? ""} ${role ?? ""}`).includes(searchKey(query.trim())),
  );
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="threshold-people-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(900px, 95vw)" }}
    >
      <div className="space-y-5 p-8">
        <h2 id="threshold-people-title" className="text-xl font-semibold text-text">
          {t("thresholds.chooseUsers")}
        </h2>
        <input
          type="search"
          aria-label={t("thresholds.searchUsers")}
          placeholder={t("thresholds.searchUsers")}
          className={controlClass}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="max-h-96 overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("thresholds.userName")}</TableHead>
                <TableHead>{t("thresholds.role")}</TableHead>
                <TableHead>{t("thresholds.email")}</TableHead>
                <TableHead>{t("thresholds.profile")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={4} emptyMessage={t("thresholds.noMatch")}>
              {shown.map(({ id, name, role, email, profile }) => (
                <TableRow key={id}>
                  <TableCell>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={t("thresholds.select", { name })}
                        checked={chosen.includes(id)}
                        onChange={(event) =>
                          setChosen(
                            event.target.checked
                              ? [...chosen, id]
                              : chosen.filter((other) => other !== id),
                          )
                        }
                      />
                      {name}
                    </label>
                  </TableCell>
                  <TableCell>{role ? accessName(role, t) : "—"}</TableCell>
                  <TableCell>{email ?? "—"}</TableCell>
                  <TableCell>{profile ? accessName(profile, t) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-end gap-3">
          <span role="status" className="grow text-sm text-text-muted">
            {t("thresholds.chosen", { count: chosen.length })}
          </span>
          <Button variant="secondary" onPress={onClose}>
            {t("thresholds.cancel")}
          </Button>
          <Button isDisabled={!chosen.length} onPress={() => onChoose([...chosen])}>
            {t("thresholds.allocate")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
