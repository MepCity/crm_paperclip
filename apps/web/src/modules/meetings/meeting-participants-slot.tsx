"use client";

import type { RecordData } from "@crm/core/records";
import { useState } from "react";
import { formSaveBannerMessage } from "@/components/records/form/form-save-error";
import { SelectRecordDialog } from "@/components/records/form/select-record-dialog";
import { Button } from "@/components/ui/button";
import { RecordChoice } from "@/components/ui/record-choice";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUpdateRecord } from "@/lib/api/client/hooks";
import {
  addParticipant,
  MEETING_PARTICIPANT_MODULES,
  participantEntries,
  participantValue,
} from "@/lib/records/meeting-participants";
import { resolveModuleScreenByApiName } from "../registry";
import { meetingParticipants } from "./meeting-participants";
import { MeetingsParticipantsCard } from "./meetings-participants-card";

/**
 * Participants card with a working Add (MD-47). Provisional: Add asks for Contacts or Leads,
 * opens the record picker, and writes the extended list to the record; no invitation is sent.
 */
export function MeetingParticipantsSlot({ record }: { record: RecordData }) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const update = useUpdateRecord("Events");
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<"closed" | "module" | "record">("closed");
  const [module, setModule] = useState<string>(MEETING_PARTICIPANT_MODULES[0]);
  return (
    <>
      <MeetingsParticipantsCard
        participants={meetingParticipants(record.fields.Participants)}
        onAdd={() => !update.isPending && setStep("module")}
        addDisabled={update.isPending}
      />
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger" data-participants-error>
          {error}
        </p>
      ) : null}
      {step === "module" ? (
        <TopAlignedModal isOpen onOpenChange={(open) => !open && setStep("closed")}>
          <div className="p-6" data-participants-module-step>
            <h2 className="mb-3 text-xl font-semibold">{t("work.meetings.addParticipants")}</h2>
            <RecordChoice
              label={t("work.meetings.participantType")}
              value={module}
              onChange={(next) => setModule(next ?? MEETING_PARTICIPANT_MODULES[0])}
              options={MEETING_PARTICIPANT_MODULES.map((m) => ({
                value: m,
                label: adapter.getModulePlural(m, resolveModuleScreenByApiName(m)?.pluralLabel),
              }))}
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" size="md" onPress={() => setStep("closed")}>
                {t("common.actions.cancel")}
              </Button>
              <Button
                variant="primary"
                size="md"
                isDisabled={update.isPending}
                onPress={() => setStep("record")}
              >
                {t("records.utilities.next")}
              </Button>
            </div>
          </div>
        </TopAlignedModal>
      ) : null}
      {step === "record" ? (
        <SelectRecordDialog
          module={module}
          onCancel={() => setStep("closed")}
          onDone={(selected) => {
            const next = addParticipant(participantEntries(record.fields.Participants), selected);
            setStep("closed");
            setError(null);
            update.mutate(
              { id: record.id, input: { Participants: participantValue(next) as never } },
              {
                onError: (e) =>
                  setError(formSaveBannerMessage(e) ?? t("work.meetings.participantsFailed")),
              },
            );
          }}
        />
      ) : null}
    </>
  );
}
