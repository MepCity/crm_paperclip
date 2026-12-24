import { projectFrom } from "@crm/core/records/project-templates";
import { createElement } from "react";
import { english } from "@/i18n/catalogs";
import { CreateProjectDialog } from "../projects/template-dialogs";
import type { ModuleScreenDefinition } from "../types";
import { readStageValue, stageOptionKind } from "./deals-stage-utils";

/** A won deal is where a project starts; the Projects card offers it for every deal. */
export const dealProjectCommands: NonNullable<
  ModuleScreenDefinition["detail"]["recordCommands"]
> = (record, module, dialog) =>
  stageOptionKind(module, readStageValue(record)) === "won"
    ? [
        {
          id: "create-project",
          label: english.projects.template.create,
          variant: "secondary",
          onPress: () =>
            dialog((onClose) =>
              createElement(CreateProjectDialog, {
                initial: projectFrom("Deals", record),
                onClose,
              }),
            ),
        },
      ]
    : [];
