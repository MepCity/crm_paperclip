"use client";

import { RecordDetailScreen } from "@/components/records/detail/record-detail-screen";
import {
  moduleListDefaultPath,
  moduleRecordClonePath,
  moduleRecordEditPath,
  moduleRecordMergePath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import type { ModuleScreenDefinition } from "./types";

const paths = {
  defaultList: moduleListDefaultPath,
  record: moduleRecordPath,
  edit: moduleRecordEditPath,
  clone: moduleRecordClonePath,
  merge: moduleRecordMergePath,
};

/** The record page of any module, for its own address and for the Split presentation of a list. */
export function ModuleRecordDetail({
  definition,
  orgSlug,
  recordId,
}: {
  definition: ModuleScreenDefinition;
  orgSlug: string;
  recordId: string;
}) {
  const Screen = definition.detail.Screen ?? RecordDetailScreen;
  return <Screen orgSlug={orgSlug} recordId={recordId} paths={paths} definition={definition} />;
}
