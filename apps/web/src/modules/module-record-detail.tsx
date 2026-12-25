"use client";

import type { ComponentType } from "react";
import { RecordDetailScreen } from "@/components/records/detail/record-detail-screen";
import {
  moduleListDefaultPath,
  moduleRecordClonePath,
  moduleRecordEditPath,
  moduleRecordMergePath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { usePageDefinition } from "./page-definition";
import type { ModuleRecordDetailScreenProps, ModuleScreenDefinition } from "./types";

const paths = {
  defaultList: moduleListDefaultPath,
  record: moduleRecordPath,
  edit: moduleRecordEditPath,
  clone: moduleRecordClonePath,
  merge: moduleRecordMergePath,
};

type RecordPageProps = { orgSlug: string; recordId: string };

/** The record page of a module that has one of its own, which brings its definition along. */
export const recordPage = (
  Screen: ComponentType<ModuleRecordDetailScreenProps>,
  definition: ModuleScreenDefinition,
) =>
  function RecordPage(props: RecordPageProps) {
    return <Screen {...props} paths={paths} definition={definition} />;
  };

/** The record page of every other module. */
export function SharedRecordPage(props: RecordPageProps) {
  return <RecordDetailScreen {...props} paths={paths} definition={usePageDefinition()} />;
}
