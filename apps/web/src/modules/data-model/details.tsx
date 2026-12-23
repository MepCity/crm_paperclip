"use client";

import { X } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type Connection,
  type DataModel,
  type Entity,
  fieldPage,
  layoutPage,
  type ModelField,
} from "./model";
import type { ModelNames } from "./names";

interface Shared {
  orgSlug: string;
  /** The whole model: a connection to something that is not shown is still one. */
  model: DataModel;
  names: ModelNames;
  onPickEntity: (id: string) => void;
  onPickConnection: (id: string) => void;
}

/** Everything about one entity, beside the map or the list. */
export function EntityDetails({
  entity,
  onOnlyThis,
  onClose,
  ...shared
}: Shared & { entity: Entity; onOnlyThis: () => void; onClose: () => void }) {
  const t = useUiTranslations();
  const { orgSlug, model, names } = shared;
  const name = names.entity(entity.id);
  const connections = model.connections.filter(
    ({ from, to }) => from === entity.id || to === entity.id,
  );
  const layout = layoutPage(orgSlug, entity);
  const fields = fieldPage(orgSlug, entity, null);
  return (
    <Panel label={t("dataModel.panel.entity", { name })} title={name} onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <Fact name={t("dataModel.panel.kind")}>
          {names.kind(entity)}
          {entity.hidden ? ` (${t("dataModel.hidden")})` : ""}
        </Fact>
        <Fact name={t("dataModel.panel.apiName")}>
          <span className="break-all font-mono">{entity.apiName}</span>
        </Fact>
      </dl>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Button variant="secondary" size="sm" onPress={onOnlyThis}>
          {t("dataModel.panel.onlyThis")}
        </Button>
        {fields && (
          <Link href={fields}>
            {t(entity.field ? "dataModel.panel.editField" : "dataModel.panel.editFields")}
          </Link>
        )}
        {layout && <Link href={layout}>{t("dataModel.panel.editLayout")}</Link>}
        {!fields && <span className="text-text-muted">{t("dataModel.panel.fixed")}</span>}
      </div>
      <section aria-label={t("dataModel.panel.connections")} className="space-y-2">
        <h4 className="text-sm font-semibold text-text">
          {t("dataModel.panel.connections")} ({connections.length})
        </h4>
        {connections.length ? (
          <ConnectionList {...shared} connections={connections} />
        ) : (
          <p className="text-sm text-text-muted">{t("dataModel.panel.noConnections")}</p>
        )}
      </section>
      <section aria-label={t("dataModel.panel.fields")} className="space-y-2">
        <h4 className="text-sm font-semibold text-text">
          {t("dataModel.panel.fields")} ({entity.fields.length})
        </h4>
        <ul className="divide-y divide-border border-y border-border text-sm">
          {entity.fields.map((field) => (
            <FieldRow
              key={field.apiName}
              field={field}
              names={names}
              entity={entity}
              href={fieldPage(orgSlug, entity, field)}
            />
          ))}
        </ul>
      </section>
    </Panel>
  );
}

function FieldRow({
  field,
  entity,
  names,
  href,
}: {
  field: ModelField;
  entity: Entity;
  names: ModelNames;
  href: string | null;
}) {
  const t = useUiTranslations();
  const label = names.field(entity, field);
  return (
    <li className="py-1.5">
      <span className="flex items-baseline gap-2">
        {href ? <Link href={href}>{label}</Link> : <span className="text-text">{label}</span>}
        <span className="ml-auto shrink-0 text-text-muted">{names.type(field)}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
        <span className="break-all font-mono">{field.apiName}</span>
        {field.required && <Badge variant="neutral">{t("dataModel.panel.mandatory")}</Badge>}
        {field.unique && <Badge variant="neutral">{t("dataModel.panel.unique")}</Badge>}
        {field.custom && <Badge variant="success">{t("dataModel.panel.custom")}</Badge>}
      </span>
    </li>
  );
}

/** One connection: what it means, the field that makes it and where it shows. */
export function ConnectionDetails({
  connection,
  onClose,
  ...shared
}: Shared & { connection: Connection; onClose: () => void }) {
  const t = useUiTranslations();
  const { orgSlug, model, names, onPickEntity } = shared;
  const { field, lists, from, to } = connection;
  const holder = names.entityOf(from);
  const href = field && holder ? fieldPage(orgSlug, holder, field) : null;
  const others = model.connections.filter(
    (other) =>
      other.id !== connection.id &&
      ((other.from === from && other.to === to) || (other.from === to && other.to === from)),
  );
  const goTo = (id: string) => (
    <button
      type="button"
      className="text-left font-semibold text-accent-blue hover:underline"
      onClick={() => onPickEntity(id)}
    >
      {names.entity(id)}
    </button>
  );
  return (
    <Panel
      label={t("dataModel.panel.connection")}
      title={names.through(connection)}
      onClose={onClose}
    >
      <p className="text-sm text-text">{names.explain(connection)}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <Fact name={t("dataModel.panel.kind")}>{names.connection(connection)}</Fact>
        <Fact name={t("dataModel.panel.from")}>{goTo(from)}</Fact>
        <Fact name={t("dataModel.panel.to")}>{goTo(to)}</Fact>
        {field && holder && (
          <>
            <Fact name={t("dataModel.panel.field")}>{names.field(holder, field)}</Fact>
            <Fact name={t("dataModel.panel.apiName")}>
              <span className="break-all font-mono">{field.apiName}</span>
            </Fact>
            <Fact name={t("dataModel.panel.dataType")}>{names.type(field)}</Fact>
            <Fact name={t("dataModel.panel.mandatory")}>
              {t(field.required ? "dataModel.panel.yes" : "dataModel.panel.no")}
            </Fact>
          </>
        )}
        {lists.length > 0 && (
          <Fact name={t("dataModel.panel.lists")}>
            {lists.map((list) => (
              <span key={list.id} className="block">
                {t("dataModel.panel.on", {
                  list: names.list(list),
                  module: names.entity(list.on),
                })}
              </span>
            ))}
          </Fact>
        )}
      </dl>
      <p className="text-sm">
        {href ? (
          <Link href={href}>{t("dataModel.panel.editField")}</Link>
        ) : (
          <span className="text-text-muted">{t("dataModel.panel.fixed")}</span>
        )}
      </p>
      {others.length > 0 && (
        <section aria-label={t("dataModel.panel.connections")}>
          <h4 className="mb-2 text-sm font-semibold text-text">
            {t("dataModel.panel.connections")}
          </h4>
          <ConnectionList {...shared} connections={others} />
        </section>
      )}
    </Panel>
  );
}

export function ConnectionList({
  connections,
  names,
  onPickConnection,
}: Shared & { connections: readonly Connection[] }) {
  const t = useUiTranslations();
  return (
    <ul className="space-y-1 text-sm">
      {connections.map((connection) => (
        <li key={connection.id}>
          <button
            type="button"
            className="text-left hover:underline"
            onClick={() => onPickConnection(connection.id)}
          >
            <span className="font-semibold text-accent-blue">
              {t("dataModel.panel.outgoing", {
                name: names.entity(connection.from),
                other: names.entity(connection.to),
              })}
            </span>
            <span className="block text-xs text-text-muted">
              {connection.field && connection.kind !== "subform"
                ? `${names.connection(connection)}: ${names.through(connection)}`
                : names.connection(connection)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-muted">{name}</dt>
      <dd className="min-w-0 text-text">{children}</dd>
    </>
  );
}

function Panel({
  label,
  title,
  onClose,
  children,
}: {
  label: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const id = useId();
  return (
    <aside
      aria-label={label}
      className="max-h-[720px] w-80 shrink-0 space-y-4 overflow-y-auto rounded-md border border-border bg-surface p-4"
    >
      <div className="flex items-start gap-2">
        <h3 id={id} className="min-w-0 grow break-words text-lg font-semibold text-text">
          {title}
        </h3>
        <Button variant="ghost" size="sm" aria-label={t("dataModel.panel.close")} onPress={onClose}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {children}
    </aside>
  );
}
