"use client";

import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import {
  type CreateInvitationAction,
  type InviteAccessOptions,
  InviteMemberDialog,
} from "@/components/members/invite-member-dialog";
import {
  type MemberAccessInfo,
  MemberAccessPickers,
} from "@/components/members/member-access-cells";
import { RemoveMemberButton } from "@/components/members/remove-member-button";
import {
  type RemoveSecondFactorAction,
  RemoveSecondFactorButton,
} from "@/components/members/remove-second-factor-button";
import {
  type CreateResetLinkAction,
  ResetPasswordButton,
} from "@/components/members/reset-password-button";
import { type ChangeRoleAction, RoleControl } from "@/components/members/role-control";
import { type MemberRole, translatedRoleLabel } from "@/components/members/roles";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Select, SelectItem } from "@/components/ui/select";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { type ActionState, initialActionState } from "@/lib/action";
import { SettingsTabs } from "./settings-tabs";

export type UserRow = {
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  joinedAt: string;
};

export type UserAccessInfo = MemberAccessInfo;

export type UserLocalization = {
  language?: string;
  locale: string;
  datePattern?: string;
  clock?: 12 | 24;
  timeZone: string;
};

export type RemoveUserAction = (
  userId: string,
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

type StatusFilter = "active" | "admin";

/** First word(s) / last word of a display name, for the First Name and Last Name rows. */
export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return { first: parts[0] ?? "", last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] ?? "" };
}

/**
 * Users tab of Setup → Users (reference master–detail split): the list of members on the left,
 * the selected user's details on the right. Writes reuse the members actions and the
 * member-access API; nothing here decides access on its own.
 */
export function UsersScreen({
  orgSlug,
  users,
  currentUserId,
  canManage,
  access,
  groupsByUser,
  localization,
  inviteAction,
  inviteOptions,
  onChangeRole,
  onRemove,
  onResetPassword,
  secondFactors,
  waitingMail,
  onRemoveSecondFactor,
}: {
  orgSlug: string;
  users: readonly UserRow[];
  currentUserId: string;
  canManage: boolean;
  access?: UserAccessInfo;
  groupsByUser: Readonly<Record<string, readonly string[]>>;
  localization: UserLocalization;
  inviteAction?: CreateInvitationAction;
  inviteOptions?: InviteAccessOptions;
  onChangeRole?: ChangeRoleAction;
  onRemove?: RemoveUserAction;
  onResetPassword?: CreateResetLinkAction;
  /** Who uses two-step sign-in; absent when the viewer does not manage users. */
  secondFactors?: readonly string[];
  /** E-mails waiting to be sent, by user. */
  waitingMail?: Readonly<Record<string, number>>;
  onRemoveSecondFactor?: RemoveSecondFactorAction;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const [filter, setFilter] = useState<StatusFilter>("active");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ownerId = useMemo(
    () => Object.entries(access?.byUser ?? {}).find(([, a]) => a.isOwner)?.[0] ?? null,
    [access],
  );
  const counts = {
    active: users.length,
    admin: users.filter((u) => u.role === "admin").length,
  };
  const visible = users.filter((u) => {
    if (filter === "admin" && u.role !== "admin") return false;
    const q = foldCase(query.trim());
    return !q || foldCase(u.name).includes(q) || foldCase(u.email).includes(q);
  });
  const selected =
    users.find((u) => u.userId === selectedId) ??
    users.find((u) => u.userId === currentUserId) ??
    users[0];
  const checkable = visible.filter((u) => u.userId !== ownerId);
  const allChecked = checkable.length > 0 && checkable.every((u) => checked.has(u.userId));

  const mayChange = (userId: string) =>
    canManage && (access?.grantable?.userIds.includes(userId) ?? true);

  /** One's own password and second step, and the owner's, are never taken away from here. */
  const mayHelp = (userId: string) =>
    mayChange(userId) && userId !== currentUserId && userId !== ownerId;

  const nameOf = (list: readonly { id: string; name: string }[], id: string | undefined) =>
    accessName(list.find((item) => item.id === id)?.name ?? "", t);

  return (
    <section
      className="flex min-h-[calc(100vh-10rem)] flex-col rounded-lg border border-border bg-surface"
      data-settings-access
    >
      <SettingsTabs set="users" orgSlug={orgSlug} canManage={canManage} />
      {error ? (
        <div className="px-6 pt-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex w-full shrink-0 flex-col gap-3 border-border p-6 md:w-[22rem] md:border-r lg:w-[26rem]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select
              label={t("access.users.statusFilter")}
              hideLabel
              items={[
                { id: "active", name: t("access.users.activeUsers", { count: counts.active }) },
                { id: "admin", name: t("access.users.adminUsers", { count: counts.admin }) },
              ]}
              selectedKey={filter}
              onSelectionChange={(key) => setFilter(key === "admin" ? "admin" : "active")}
            >
              {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
            </Select>
            {canManage && inviteAction ? (
              <div className="inline-flex shrink-0 items-center" data-split-button>
                <InviteMemberDialog
                  action={inviteAction}
                  accessOptions={inviteOptions}
                  trigger={
                    <Button size="splitPrimary" className="rounded-r-none">
                      <Icons.plus aria-hidden="true" className="h-4 w-4" />
                      {t("access.users.newUser")}
                    </Button>
                  }
                />
                <span
                  aria-hidden="true"
                  className="h-(--size-button-split-height) w-px bg-(--color-primary-divider)"
                />
                <MenuTrigger>
                  <Button
                    aria-label={t("access.users.moreActions")}
                    size="splitArrow"
                    className="rounded-l-none"
                  >
                    <Icons.chevronDown aria-hidden="true" className="h-4 w-4" />
                  </Button>
                  <Menu
                    onAction={(key) => {
                      if (key === "activate")
                        router.push(`/crm/${orgSlug}/settings/activate-users`);
                    }}
                  >
                    <MenuItem id="activate">{t("access.tabs.activateUsers")}</MenuItem>
                  </Menu>
                </MenuTrigger>
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-3 border-b border-border pb-2">
            {canManage ? (
              <Checkbox
                label={t("access.users.selectAll")}
                hideLabel
                isSelected={allChecked}
                isDisabled={checkable.length === 0}
                onChange={(on) =>
                  setChecked(on ? new Set(checkable.map((u) => u.userId)) : new Set())
                }
              />
            ) : null}
            <Icons.filterSearch aria-hidden="true" className="h-4 w-4 text-text-muted" />
            <input
              type="search"
              aria-label={t("access.users.search")}
              placeholder={t("access.users.searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-md text-text outline-none placeholder:text-text-muted"
            />
          </div>
          <ul aria-label={t("access.tabs.users")} className="flex flex-col">
            {visible.length === 0 ? (
              <li className="py-6 text-center text-sm text-text-muted">
                {t("access.users.empty")}
              </li>
            ) : null}
            {visible.map((user) => {
              const info = access?.byUser[user.userId];
              const isOwner = user.userId === ownerId;
              const isSelected = user.userId === selected?.userId;
              const roleName = nameOf(access?.roles ?? [], info?.roleId);
              const profileName = nameOf(access?.profiles ?? [], info?.profileId);
              return (
                <li
                  key={user.userId}
                  data-user-row={user.userId}
                  className={`flex items-center gap-3 px-2 py-3 ${isSelected ? "bg-primary-subtle" : ""}`}
                >
                  <span className="w-5 shrink-0">
                    {canManage && !isOwner ? (
                      <Checkbox
                        label={t("access.users.selectUser", { name: user.name })}
                        hideLabel
                        isSelected={checked.has(user.userId)}
                        onChange={(on) => {
                          const next = new Set(checked);
                          if (on) next.add(user.userId);
                          else next.delete(user.userId);
                          setChecked(next);
                        }}
                      />
                    ) : null}
                  </span>
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => setSelectedId(user.userId)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Avatar ring={isSelected} online={user.userId === currentUserId} size="3rem" />
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-2 truncate text-md font-semibold text-text">
                        {user.name}
                        {user.userId === currentUserId ? (
                          <Badge>{t("access.users.you")}</Badge>
                        ) : null}
                      </span>
                      <span className="truncate text-sm text-text-muted">
                        {access ? (
                          <>
                            {roleName || translatedRoleLabel(user.role, t)},{" "}
                            {isOwner ? <SuperAdminPill solid /> : profileName}
                          </>
                        ) : (
                          translatedRoleLabel(user.role, t)
                        )}
                      </span>
                      <span className="truncate text-sm text-text">{user.email}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {selected ? (
          <UserDetail
            key={selected.userId}
            user={selected}
            isOwner={selected.userId === ownerId}
            canManage={mayChange(selected.userId)}
            access={access}
            groups={groupsByUser[selected.userId] ?? []}
            localization={localization}
            roleName={nameOf(access?.roles ?? [], access?.byUser[selected.userId]?.roleId)}
            profileName={nameOf(access?.profiles ?? [], access?.byUser[selected.userId]?.profileId)}
            others={users}
            onChangeRole={onChangeRole}
            onRemove={onRemove}
            onResetPassword={mayHelp(selected.userId) ? onResetPassword : undefined}
            secondFactor={secondFactors?.includes(selected.userId)}
            waitingMail={waitingMail?.[selected.userId]}
            onRemoveSecondFactor={
              mayHelp(selected.userId) && secondFactors?.includes(selected.userId)
                ? onRemoveSecondFactor
                : undefined
            }
            report={setError}
          />
        ) : null}
      </div>
    </section>
  );
}

function Avatar({ ring, online, size }: { ring: boolean; online?: boolean; size: string }) {
  return (
    <span
      className={`relative inline-flex shrink-0 rounded-full ${ring ? "ring-2 ring-warning ring-offset-2 ring-offset-surface" : ""}`}
    >
      <UserAvatarPlaceholder size={size} />
      {online === undefined ? null : (
        <span
          aria-hidden="true"
          data-presence={online ? "online" : "offline"}
          className={`absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-surface ${online ? "bg-success" : "bg-text-muted"}`}
        />
      )}
    </span>
  );
}

function SuperAdminPill({ solid = false }: { solid?: boolean }) {
  const t = useUiTranslations();
  return solid ? (
    <span className="inline-flex rounded px-1.5 text-sm font-semibold text-primary-text bg-warning">
      {t("access.common.superAdmin")}
    </span>
  ) : (
    <span className="inline-flex rounded-full border border-warning bg-warning/10 px-3 py-0.5 text-sm font-semibold text-warning">
      {t("access.common.superAdmin")}
    </span>
  );
}

function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[12rem_1fr] items-center gap-6 py-2">
      <dt className="text-right text-md text-text-muted">{label}</dt>
      <dd className="min-w-0 text-md text-text">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="pt-4 text-md font-semibold text-text">{title}</h3>
      <dl className="flex flex-col">{children}</dl>
    </section>
  );
}

function UserDetail({
  user,
  isOwner,
  canManage,
  access,
  groups,
  localization,
  roleName,
  profileName,
  onChangeRole,
  onRemove,
  onResetPassword,
  secondFactor,
  onRemoveSecondFactor,
  report,
  waitingMail,
  others,
}: {
  user: UserRow;
  others: readonly UserRow[];
  isOwner: boolean;
  canManage: boolean;
  access?: UserAccessInfo;
  groups: readonly string[];
  localization: UserLocalization;
  roleName: string;
  profileName: string;
  onChangeRole?: ChangeRoleAction;
  onRemove?: RemoveUserAction;
  onResetPassword?: CreateResetLinkAction;
  secondFactor?: boolean;
  onRemoveSecondFactor?: RemoveSecondFactorAction;
  report: (message: string | null) => void;
  waitingMail?: number;
}) {
  const t = useUiTranslations();
  const [expanded, setExpanded] = useState(true);
  const [editing, setEditing] = useState(false);
  const { first, last } = splitName(user.name);
  const editable = canManage && Boolean(onChangeRole && onRemove);
  const managerId = access?.byUser[user.userId]?.reportsTo ?? null;
  const reports = others.filter(({ userId }) => access?.byUser[userId]?.reportsTo === user.userId);
  const managers = others
    .filter(({ userId }) => userId !== user.userId)
    .map(({ userId, name }) => ({
      id: userId,
      name: `${name} (${accessName(
        access?.roles.find(({ id }) => id === access.byUser[userId]?.roleId)?.name ?? "",
        t,
      )})`,
    }));
  return (
    <article
      aria-label={t("access.users.details", { name: user.name })}
      className="min-w-0 flex-1 p-6 lg:px-10"
    >
      <header className="flex flex-wrap items-start gap-6">
        <Avatar ring={false} size="6rem" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold text-text">{user.name}</h2>
            {isOwner ? <SuperAdminPill /> : null}
            {editable ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("access.users.editUser")}
                aria-pressed={editing}
                onPress={() => setEditing((on) => !on)}
              >
                <Icons.fieldEdit aria-hidden="true" className="h-4 w-4" />
              </Button>
            ) : null}
            {onResetPassword ? (
              <ResetPasswordButton userId={user.userId} name={user.name} action={onResetPassword} />
            ) : null}
            {onRemoveSecondFactor ? (
              <RemoveSecondFactorButton
                userId={user.userId}
                name={user.name}
                action={onRemoveSecondFactor}
              />
            ) : null}
          </div>
          {roleName ? <p className="text-md text-text-muted">{roleName}</p> : null}
          <p className="flex items-center gap-2 text-md wrap-anywhere text-text">
            <Icons.envelope aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
            {user.email}
          </p>
        </div>
      </header>
      {editing && editable && onChangeRole && onRemove ? (
        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-md border border-border p-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm text-text-muted">{t("access.users.membership")}</span>
            <RoleControl
              userId={user.userId}
              name={user.name}
              role={user.role}
              onChangeRole={onChangeRole}
              report={report}
              mayGrantAdmin={!access?.grantable}
            />
          </div>
          {access ? (
            <MemberAccessPickers
              access={access}
              userId={user.userId}
              name={user.name}
              report={report}
              showLabels
              managers={managers}
            />
          ) : null}
          <RemoveMemberButton
            name={user.name}
            waitingMail={waitingMail}
            reports={reports.length}
            managers={managers}
            manager={managerId}
            report={report}
            onRemove={(form) => onRemove(user.userId, initialActionState, form)}
          />
        </div>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        className="mt-6"
        aria-expanded={expanded}
        onPress={() => setExpanded((on) => !on)}
      >
        {expanded ? t("access.users.hideDetails") : t("access.users.showDetails")}
        {expanded ? (
          <Icons.chevronUp aria-hidden="true" className="h-4 w-4 text-primary" />
        ) : (
          <Icons.chevronDown aria-hidden="true" className="h-4 w-4 text-primary" />
        )}
      </Button>
      {expanded ? (
        <div className="flex flex-col" data-testid="user-detail-sections">
          <Section title={t("access.users.sections.userInformation")}>
            <Row label={t("access.users.fields.firstName")}>{first}</Row>
            <Row label={t("access.users.fields.lastName")}>{last}</Row>
            <Row label={t("access.common.email")}>
              <a className="text-primary wrap-anywhere" href={`mailto:${user.email}`}>
                {user.email}
              </a>
            </Row>
            <Row label={t("access.common.role")}>
              {roleName || translatedRoleLabel(user.role, t)}
            </Row>
            <Row label={t("access.common.profile")}>{profileName}</Row>
            {access?.reporting ? (
              <>
                <Row label={t("access.users.reportsTo")}>
                  {others.find(({ userId }) => userId === managerId)?.name ??
                    t("access.users.nobody")}
                </Row>
                <Row label={t("access.users.reports")}>
                  {reports.map(({ name }) => name).join(", ") || "-"}
                </Row>
              </>
            ) : null}
            {secondFactor === undefined ? null : (
              <Row label={t("security.remove.status")}>
                {t(secondFactor ? "security.remove.on" : "security.remove.off")}
              </Row>
            )}
            <Row label={t("access.users.fields.alias")} />
            <Row label={t("access.users.fields.phone")} />
            <Row label={t("access.users.fields.mobile")} />
            <Row label={t("access.users.fields.website")} />
            <Row label={t("access.users.fields.fax")} />
            <Row label={t("access.users.fields.dateOfBirth")} />
          </Section>
          <Section title={t("access.users.sections.addressInformation")}>
            <Row label={t("access.users.fields.street")} />
            <Row label={t("access.users.fields.city")} />
            <Row label={t("access.users.fields.state")} />
            <Row label={t("access.users.fields.zipCode")} />
            <Row label={t("access.users.fields.country")} />
          </Section>
          <Section title={t("access.users.sections.auditInformation")}>
            <Row label={t("access.users.fields.createdBy")} />
            <Row label={t("access.users.fields.modifiedBy")} />
            <Row label={t("access.users.fields.invitedBy")} />
            <Row label={t("access.users.fields.confirmedTime")}>{user.joinedAt}</Row>
          </Section>
          <Section title={t("access.users.sections.localization")}>
            <Row label={t("access.users.fields.language")}>{localization.language ?? "-"}</Row>
            <Row label={t("access.users.fields.countryLocale")}>{localization.locale}</Row>
            <Row label={t("access.users.fields.dateFormat")}>{localization.datePattern ?? "-"}</Row>
            <Row label={t("access.users.fields.timeFormat")}>
              {localization.clock ? t("access.users.hours", { clock: localization.clock }) : "-"}
            </Row>
            <Row label={t("access.users.fields.timeZone")}>{localization.timeZone}</Row>
          </Section>
          <Section title={t("access.users.sections.groups")}>
            <Row label={t("access.users.fields.memberIn")}>
              {groups.length ? groups.join(", ") : "-"}
            </Row>
          </Section>
        </div>
      ) : null}
    </article>
  );
}
