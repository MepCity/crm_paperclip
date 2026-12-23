import type { FieldDefinition } from "../records/contract";
import type { WizardForm } from "./check";
import { newButton, newScreen, newSection, type WizardDefinition, type WizardInput } from "./model";

const field = (apiName: string, rest: Partial<FieldDefinition> = {}): FieldDefinition => ({
  apiName,
  label: apiName.replaceAll("_", " "),
  dataType: "text",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { create: true, edit: true, view: true, quickCreate: true },
  ...rest,
});

/** A short leads form. */
export const testForm: WizardForm = {
  layoutId: "Leads:layout:default",
  fields: [
    field("Last_Name", { required: true }),
    field("First_Name"),
    field("Salutation"),
    field("Company", { required: true }),
    field("City"),
    field("Lead_Source"),
    field("Description"),
    field("Created_By", { readOnly: true }),
  ],
  placeable: ["Last_Name", "First_Name", "Company", "City", "Lead_Source", "Description"],
  companions: { First_Name: ["Salutation"] },
  mandatory: ["Last_Name", "Company"],
};

/** Name -> Company -> Notes, saved on the last screen. */
export function testWizard(): WizardDefinition {
  const screens = [
    newScreen("Name", { x: 0, y: 0 }, [newSection("Person", ["First_Name", "Last_Name"])]),
    newScreen("Company", { x: 300, y: 0 }, [
      newSection("Work", ["Company", "City", "Lead_Source"]),
    ]),
    newScreen("Notes", { x: 600, y: 0 }, [newSection("More", ["Description"])]),
  ];
  screens[0]?.buttons.push(newButton("Next", { link: screens[1]?.id ?? "" }));
  screens[1]?.buttons.push(newButton("Next", { link: screens[2]?.id ?? "" }));
  screens[2]?.buttons.push(newButton("Save", { save: true }));
  return { home: screens[0]?.id ?? "", screens };
}

export const testInput = (
  definition: WizardDefinition = testWizard(),
  rest: Partial<WizardInput> = {},
): WizardInput => ({
  name: "New lead",
  module: "Leads",
  layoutId: "Leads:layout:default",
  profiles: [],
  definition,
  ...rest,
});
