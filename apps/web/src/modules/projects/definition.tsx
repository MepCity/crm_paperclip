import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import { activityLists, attachmentsList, notesList } from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import { planList, timeList } from "./related-lists";
import { CreateProjectDialog, SaveAsTemplateDialog } from "./template-dialogs";

const { empty } = english.projects;

/** Built on first use: the shared cards import the registry, which imports this file. */
export const projectsScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    apiName: "Projects",
    navigation: { id: "projects", icon: Icons.projects },
    title: { field: "Project_Name", label: english.metadata.fields.Project_Name },
    searchColumns: ["Project_Name", "Status", "Start_Date", "End_Date", "Owner"],
    sortFieldLabels: [
      "Created Time",
      "End Date",
      "Modified Time",
      "Progress (%)",
      "Project Name",
      "Project Owner",
      "Start Date",
      "Status",
    ],
    massActions: true,
    empty: {
      heading: empty.heading,
      text: empty.text,
      createLabel: empty.start,
      cards: [
        { ...empty.connect, icon: Icons.briefcase },
        { ...empty.track, icon: Icons.barChart },
        { ...empty.deliver, icon: Icons.checkSquare },
      ],
    },
    form: {
      omitted: [...INVENTORY_OMITTED_FIELDS, "Progress", "Logged_Hours", "Billable_Hours"],
      currency: "Budget",
    },
    headerCommands: (record, { editHref, dialog }) => [
      { id: "edit", label: english.common.actions.edit, variant: "secondary", href: editHref },
      {
        id: "save-as-template",
        label: english.projects.template.save,
        variant: "secondary",
        onPress: () =>
          dialog?.((close) => <SaveAsTemplateDialog project={record} onClose={close} />),
      },
    ],
    createDialog: {
      id: "from-template",
      labelKey: "projects.template.from",
      render: (close) => <CreateProjectDialog onClose={close} />,
    },
    businessCard: ["Status", "Progress", "Start_Date", "End_Date", "Owner"],
    relatedLists: [
      planList(1),
      timeList(2),
      { ...notesList("Projects"), order: 3 },
      attachmentsList("Projects", 4),
      ...activityLists("Projects", 5),
    ],
  });
