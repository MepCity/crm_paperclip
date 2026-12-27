"use client";

import type { MemberAccessRow, RoleNode } from "@crm/core/access";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Link } from "@/components/ui/link";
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
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { createAccessClient } from "./api";
import { errorText, HelpText, Screen, useLoad } from "./shared";

/** Role ids below `roleId` (used so a role cannot be moved under itself). */
export function descendantIds(roles: readonly RoleNode[], roleId: string): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    for (const r of roles) {
      if (r.parentRoleId === id && !out.has(r.id)) {
        out.add(r.id);
        walk(r.id);
      }
    }
  };
  walk(roleId);
  return out;
}

export function RoleFormDialog({
  orgSlug,
  roles,
  role,
  label,
  onDone,
}: {
  orgSlug: string;
  roles: readonly RoleNode[];
  role?: RoleNode;
  label: string;
  onDone: (saved: RoleNode) => void;
}) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const root = roles.find((r) => r.parentRoleId === null);
  const isRoot = role !== undefined && role.parentRoleId === null;
  const blocked = role ? new Set([role.id, ...descendantIds(roles, role.id)]) : new Set<string>();
  const parents = roles.filter((r) => !blocked.has(r.id));
  const [name, setName] = useState(role?.name ?? "");
  const [parent, setParent] = useState(role?.parentRoleId ?? root?.id ?? "");
  const [peers, setPeers] = useState(role?.shareWithPeers ?? false);
  const [description, setDescription] = useState(role?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <DialogTrigger>
      <Button variant={role ? "secondary" : "primary"}>{label}</Button>
      <Dialog title={role ? t("access.roles.editRoleTitle") : t("access.roles.newRoleTitle")}>
        {({ close }) => (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const saved = role
                  ? await api.updateRole(role.id, {
                      name,
                      parentRoleId: isRoot ? undefined : parent,
                      shareWithPeers: peers,
                      description,
                    })
                  : await api.createRole({
                      name,
                      parentRoleId: parent,
                      shareWithPeers: peers,
                      description,
                    });
                close();
                onDone(saved);
              } catch (e) {
                setError(errorText(e, t));
                setBusy(false);
              }
            }}
          >
            {error ? <Alert variant="danger">{error}</Alert> : null}
            <TextField
              label={t("access.roles.roleNameField")}
              value={name}
              onChange={setName}
              isRequired
            />
            {isRoot ? (
              <p className="text-sm text-text-muted">{t("access.roles.topRole")}</p>
            ) : (
              <Select
                label={t("access.roles.reportingTo")}
                items={parents}
                selectedKey={parent || null}
                onSelectionChange={(key) => setParent(String(key))}
                isRequired
              >
                {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
              </Select>
            )}
            <Checkbox
              label={t("access.roles.shareWithPeers")}
              isSelected={peers}
              onChange={setPeers}
            />
            <TextArea
              label={t("access.common.description")}
              value={description}
              onChange={setDescription}
            />
            <Button type="submit" isPending={busy}>
              {t("access.roles.saveRole")}
            </Button>
          </form>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

function RoleDeleteDialog({
  orgSlug,
  roles,
  role,
  onDone,
}: {
  orgSlug: string;
  roles: readonly RoleNode[];
  role: RoleNode;
  onDone: () => void;
}) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const [transfer, setTransfer] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  if (role.parentRoleId === null) return null;
  const descendants = descendantIds(roles, role.id);
  const targets = roles.filter(
    (candidate) => candidate.id !== role.id && !descendants.has(candidate.id),
  );

  return (
    <DialogTrigger>
      <Button variant="danger">{t("common.actions.delete")}</Button>
      <Dialog title={t("access.roles.deleteRoleTitle")}>
        {({ close }) => (
          <div className="flex flex-col gap-4">
            {deleteError ? <Alert variant="danger">{deleteError}</Alert> : null}
            <p className="text-sm text-text">{t("access.roles.deleteMessage")}</p>
            <Select
              label={t("access.roles.transferTo")}
              items={targets}
              selectedKey={transfer || null}
              onSelectionChange={(key) => setTransfer(String(key))}
              isRequired
            >
              {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
            </Select>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onPress={close}>
                {t("common.actions.cancel")}
              </Button>
              <Button
                variant="danger"
                onPress={async () => {
                  try {
                    await api.deleteRole(role.id, transfer);
                    close();
                    onDone();
                  } catch (e) {
                    setDeleteError(errorText(e, t));
                  }
                }}
              >
                {t("access.roles.deleteRole")}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </DialogTrigger>
  );
}

function RoleTreeToggle({
  name,
  open,
  toggle,
}: {
  name: string;
  open: boolean;
  toggle: () => void;
}) {
  const t = useUiTranslations();
  return (
    <button
      type="button"
      className="flex size-5 shrink-0 cursor-pointer items-center justify-center border border-border bg-surface text-xs leading-none text-text"
      aria-label={t(open ? "access.roles.collapse" : "access.roles.expand", { name })}
      aria-expanded={open}
      onClick={toggle}
    >
      {open ? "−" : "+"}
    </button>
  );
}

function TreeNode({
  orgSlug,
  roles,
  node,
  expanded,
  toggle,
  reload,
}: {
  orgSlug: string;
  roles: readonly RoleNode[];
  node: RoleNode;
  expanded: ReadonlySet<string>;
  toggle: (id: string) => void;
  reload: () => void;
}) {
  const t = useUiTranslations();
  const children = roles.filter((r) => r.parentRoleId === node.id);
  const open = expanded.has(node.id);
  const name = accessName(node.name, t);
  return (
    <li>
      <div className="settings-role-row group relative flex flex-wrap items-center gap-2 py-1">
        {children.length > 0 ? (
          <RoleTreeToggle name={name} open={open} toggle={() => toggle(node.id)} />
        ) : (
          <span aria-hidden className="w-5 shrink-0" />
        )}
        <Link
          variant="body"
          className="data-hovered:underline"
          href={`/crm/${orgSlug}/settings/roles/${node.id}`}
        >
          {name}
        </Link>
        <div className="settings-role-actions flex flex-wrap gap-2">
          <RoleFormDialog
            orgSlug={orgSlug}
            roles={roles}
            role={node}
            label={t("common.actions.edit")}
            onDone={reload}
          />
          <RoleDeleteDialog orgSlug={orgSlug} roles={roles} role={node} onDone={reload} />
        </div>
      </div>
      {open && children.length > 0 ? (
        <ul className="settings-role-branch">
          {children.map((child) => (
            <TreeNode
              key={child.id}
              orgSlug={orgSlug}
              roles={roles}
              node={child}
              expanded={expanded}
              toggle={toggle}
              reload={reload}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function RolesScreen({ orgSlug, orgName }: { orgSlug: string; orgName: string }) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const router = useRouter();
  const [state, reload] = useLoad(api.listRoles);
  const [expansion, setExpansion] = useState<ReadonlySet<string> | null>(null);
  const [orgOpen, setOrgOpen] = useState(true);

  return (
    <Screen state={state} title={t("access.roles.title")}>
      {(roles) => {
        const expanded = expansion ?? new Set(roles.map((role) => role.id));
        const toggle = (id: string) => {
          const next = new Set(expanded);
          if (!next.delete(id)) next.add(id);
          setExpansion(next);
        };
        return (
          <>
            <HelpText>{t("access.roles.help")}</HelpText>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <RoleFormDialog
                orgSlug={orgSlug}
                roles={roles}
                label={t("access.roles.newRole")}
                onDone={(saved) => router.push(`/crm/${orgSlug}/settings/roles/${saved.id}`)}
              />
              <button
                type="button"
                className="cursor-pointer text-primary hover:underline"
                onClick={() => {
                  setOrgOpen(true);
                  setExpansion(null);
                }}
              >
                {t("access.roles.expandAll")}
              </button>
              <span aria-hidden className="text-text-muted">
                |
              </span>
              <button
                type="button"
                className="cursor-pointer text-primary hover:underline"
                onClick={() => {
                  setOrgOpen(false);
                  setExpansion(new Set());
                }}
              >
                {t("access.roles.collapseAll")}
              </button>
            </div>
            <div className="settings-role-tree">
              <div className="flex items-center gap-2 text-text">
                <RoleTreeToggle name={orgName} open={orgOpen} toggle={() => setOrgOpen(!orgOpen)} />
                <span>{orgName}</span>
              </div>
              {orgOpen && (
                <ul className="settings-role-branch" data-testid="role-tree">
                  {roles
                    .filter((role) => role.parentRoleId === null)
                    .map((root) => (
                      <TreeNode
                        key={root.id}
                        orgSlug={orgSlug}
                        roles={roles}
                        node={root}
                        expanded={expanded}
                        toggle={toggle}
                        reload={reload}
                      />
                    ))}
                </ul>
              )}
            </div>
          </>
        );
      }}
    </Screen>
  );
}

export function RoleDetailScreen({ orgSlug, roleId }: { orgSlug: string; roleId: string }) {
  const t = useUiTranslations();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const router = useRouter();
  const load = useCallback(
    async () => ({
      roles: await api.listRoles(),
      members: await api.listMembers(),
    }),
    [api],
  );
  const [state, reload] = useLoad(load);

  return (
    <Screen state={state} title={t("access.roles.detailTitle")}>
      {({ roles, members }) => {
        const role = roles.find((r) => r.id === roleId);
        if (!role) {
          return (
            <Alert variant="danger">
              {t("access.roles.notFound")}{" "}
              <Link href={`/crm/${orgSlug}/settings/roles`}>{t("access.roles.backToList")}</Link>
            </Alert>
          );
        }
        const parent = roles.find((r) => r.id === role.parentRoleId);
        const users: MemberAccessRow[] = members.filter((m) => m.roleId === role.id);
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text">{accessName(role.name, t)}</h2>
              <div className="flex gap-2">
                <RoleFormDialog
                  orgSlug={orgSlug}
                  roles={roles}
                  role={role}
                  label={t("common.actions.edit")}
                  onDone={reload}
                />
                <RoleDeleteDialog
                  orgSlug={orgSlug}
                  roles={roles}
                  role={role}
                  onDone={() => router.push(`/crm/${orgSlug}/settings/roles`)}
                />
                <Link variant="secondary" href={`/crm/${orgSlug}/settings/roles`}>
                  {t("access.roles.backToList")}
                </Link>
              </div>
            </div>
            <Card>
              <CardContent>
                <dl className="grid grid-cols-[12rem_1fr] gap-y-2 text-sm">
                  <dt className="text-text-muted">{t("access.roles.roleName")}</dt>
                  <dd>{accessName(role.name, t)}</dd>
                  <dt className="text-text-muted">{t("access.roles.reportingTo")}</dt>
                  <dd>{parent ? accessName(parent.name, t) : "—"}</dd>
                  <dt className="text-text-muted">{t("access.roles.shareWithPeers")}</dt>
                  <dd>{role.shareWithPeers ? t("access.common.yes") : t("access.common.no")}</dd>
                  <dt className="text-text-muted">{t("access.common.description")}</dt>
                  <dd>{role.description || "—"}</dd>
                </dl>
              </CardContent>
            </Card>
            <h3 className="text-md font-semibold text-text">{t("access.roles.associatedUsers")}</h3>
            <Card>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("access.common.name")}</TableHead>
                      <TableHead>{t("access.roles.emailAddress")}</TableHead>
                      <TableHead>{t("access.roles.userStatus")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody columnCount={3} emptyMessage={t("access.roles.noUsers")}>
                    {users.map((u) => (
                      <TableRow key={u.userId}>
                        <TableCell>{u.name}</TableCell>
                        <TableCell>{u.email}</TableCell>
                        <TableCell>
                          <Badge>
                            {u.isOwner ? t("access.common.superAdmin") : t("access.common.active")}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        );
      }}
    </Screen>
  );
}
