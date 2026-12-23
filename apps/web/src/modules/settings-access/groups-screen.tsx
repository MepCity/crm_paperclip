"use client";

import type { GroupDetail, GroupMemberRef, MemberAccessRow, RoleNode } from "@crm/core/access";
import { useCallback, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { Select, SelectItem } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { accessNames } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { createAccessClient } from "./api";
import { errorText, HelpText, Screen, type Translate, useLoad } from "./shared";

type Directory = {
  groups: GroupDetail[];
  roles: RoleNode[];
  members: MemberAccessRow[];
  territories: readonly { id: string; name: string }[];
};

const NO_TERRITORIES: Directory["territories"] = [];

const KINDS: readonly { id: GroupMemberRef["kind"]; labelKey: MessageKey }[] = [
  { id: "user", labelKey: "access.kinds.user" },
  { id: "role", labelKey: "access.kinds.role" },
  { id: "role_and_subordinates", labelKey: "access.kinds.roleAndSubordinates" },
  { id: "group", labelKey: "access.kinds.group" },
  { id: "territory", labelKey: "access.kinds.territory" },
  { id: "territory_and_subordinates", labelKey: "access.kinds.territoryAndSubordinates" },
];

function optionsFor(kind: GroupMemberRef["kind"], dir: Directory, selfId?: string) {
  if (kind === "user") return dir.members.map((m) => ({ id: m.userId, name: m.name }));
  if (kind === "group") return dir.groups.filter((g) => g.id !== selfId);
  if (kind === "territory" || kind === "territory_and_subordinates") return dir.territories;
  return dir.roles;
}

function memberLabel(ref: GroupMemberRef, dir: Directory, t: Translate): string {
  const key = KINDS.find((k) => k.id === ref.kind)?.labelKey;
  const kind = key ? t(key) : ref.kind;
  const name =
    optionsFor(ref.kind, dir).find((o) => o.id === ref.id)?.name ?? t("access.common.unknown");
  return t("access.common.subject", { kind, name });
}

function GroupDialog({
  orgSlug,
  dir,
  group,
  label,
  onDone,
}: {
  orgSlug: string;
  dir: Directory;
  group?: GroupDetail;
  label: string;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [members, setMembers] = useState<GroupMemberRef[]>(group?.members ?? []);
  const [kind, setKind] = useState<GroupMemberRef["kind"]>("user");
  const [memberId, setMemberId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <DialogTrigger>
      <Button variant={group ? "secondary" : "primary"}>{label}</Button>
      <Dialog
        title={group ? t("access.groups.editGroupTitle") : t("access.groups.createGroupTitle")}
      >
        {({ close }) => (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const input = { name, description, members };
                if (group) await api.updateGroup(group.id, input);
                else await api.createGroup(input);
                close();
                onDone();
              } catch (e) {
                setError(errorText(e, t));
                setBusy(false);
              }
            }}
          >
            {error ? <Alert variant="danger">{error}</Alert> : null}
            <TextField
              label={t("access.groups.groupNameField")}
              value={name}
              onChange={setName}
              isRequired
            />
            <TextArea
              label={t("access.common.description")}
              value={description}
              onChange={setDescription}
            />
            <div className="flex items-end gap-2">
              <Select
                label={t("access.groups.memberType")}
                items={KINDS.filter(
                  ({ id }) => dir.territories.length > 0 || !id.startsWith("territory"),
                )}
                selectedKey={kind}
                onSelectionChange={(key) => {
                  setKind(String(key) as GroupMemberRef["kind"]);
                  setMemberId("");
                }}
              >
                {(item) => <SelectItem id={item.id}>{t(item.labelKey)}</SelectItem>}
              </Select>
              <Select
                label={t("access.groups.groupMember")}
                items={optionsFor(kind, dir, group?.id)}
                selectedKey={memberId || null}
                onSelectionChange={(key) => setMemberId(String(key))}
              >
                {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
              </Select>
              <Button
                variant="secondary"
                isDisabled={!memberId}
                onPress={() => {
                  if (!members.some((m) => m.kind === kind && m.id === memberId)) {
                    setMembers([...members, { kind, id: memberId }]);
                  }
                  setMemberId("");
                }}
              >
                {t("access.groups.addMember")}
              </Button>
            </div>
            <ul
              className="flex flex-col gap-1 text-sm"
              aria-label={t("access.groups.groupMembers")}
            >
              {members.length === 0 ? (
                <li className="text-text-muted">{t("access.groups.noMembers")}</li>
              ) : null}
              {members.map((m) => (
                <li key={`${m.kind}:${m.id}`} className="flex items-center justify-between">
                  <span>{memberLabel(m, dir, t)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("access.common.removeName", { name: memberLabel(m, dir, t) })}
                    onPress={() => setMembers(members.filter((x) => x !== m))}
                  >
                    {t("access.common.remove")}
                  </Button>
                </li>
              ))}
            </ul>
            <Button type="submit" isPending={busy}>
              {t("access.groups.saveGroup")}
            </Button>
          </form>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

export function GroupsScreen({
  orgSlug,
  territories = NO_TERRITORIES,
}: {
  orgSlug: string;
  /** Empty while territory management is off. */
  territories?: Directory["territories"];
}) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const load = useCallback(
    async (): Promise<Directory> => ({
      groups: await api.listGroups(),
      roles: accessNames(await api.listRoles(), t),
      members: await api.listMembers(),
      territories,
    }),
    [api, t, territories],
  );
  const [state, reload] = useLoad(load);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  return (
    <Screen
      state={state}
      title={t("access.groups.title")}
      actions={
        state.status === "ready" ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-text-muted">
            <Icons.help aria-hidden className="size-4" />
            {t("access.common.help")}
          </span>
        ) : null
      }
    >
      {(dir) => (
        <>
          <HelpText>{t("access.groups.help")}</HelpText>
          <div>
            <GroupDialog
              orgSlug={orgSlug}
              dir={dir}
              label={t("access.groups.createGroup")}
              onDone={reload}
            />
          </div>
          {deleteError ? <Alert variant="danger">{deleteError}</Alert> : null}
          {dir.groups.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <svg
                aria-hidden
                viewBox="0 0 120 80"
                className="h-24 w-36 text-primary-subtle"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
              >
                <path d="M20 30 40 12h40l20 18v36H20z" className="text-border" />
                <rect x="20" y="30" width="80" height="36" className="text-border" />
                <circle cx="50" cy="48" r="2" fill="currentColor" className="text-border" />
                <circle cx="70" cy="48" r="2" fill="currentColor" className="text-border" />
              </svg>
              <p className="text-sm text-text-muted">{t("access.groups.empty")}</p>
            </div>
          ) : null}
          {dir.groups.length === 0 ? null : (
            <Card>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("access.groups.groupName")}</TableHead>
                      <TableHead>{t("access.common.description")}</TableHead>
                      <TableHead>{t("access.groups.members")}</TableHead>
                      <TableHead>{t("access.common.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody columnCount={4}>
                    {dir.groups.map((group) => (
                      <TableRow key={group.id}>
                        <TableCell>{group.name}</TableCell>
                        <TableCell>{group.description}</TableCell>
                        <TableCell>{group.members.length}</TableCell>
                        <TableCell>
                          <span className="inline-flex gap-2">
                            <GroupDialog
                              orgSlug={orgSlug}
                              dir={dir}
                              group={group}
                              label={t("common.actions.edit")}
                              onDone={reload}
                            />
                            <Button
                              variant="danger"
                              aria-label={t("access.common.deleteName", { name: group.name })}
                              onPress={async () => {
                                try {
                                  await api.deleteGroup(group.id);
                                  setDeleteError(null);
                                  reload();
                                } catch (e) {
                                  setDeleteError(errorText(e, t));
                                }
                              }}
                            >
                              {t("common.actions.delete")}
                            </Button>
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
