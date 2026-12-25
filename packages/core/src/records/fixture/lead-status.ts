/** Lead Status options plus the record category each stored value belongs to. */
export const leadStatusOptions: readonly { display: string; stored: string; category?: string }[] =
  [
    { display: "-None-", stored: "-None-" },
    { display: "Attempted to Contact", stored: "Attempted to Contact", category: "Open" },
    { display: "Contact in Future", stored: "Contact in Future", category: "Open" },
    { display: "Contacted", stored: "Contacted", category: "Open" },
    { display: "Junk Lead", stored: "Junk Lead", category: "Junk" },
    { display: "Lost Lead", stored: "Lost Lead", category: "Open" },
    { display: "Not Contacted", stored: "Not Contacted", category: "Open" },
    { display: "Pre-Qualified", stored: "Pre-Qualified", category: "Open" },
    { display: "Not Qualified", stored: "Not Qualified", category: "Not Qualified" },
  ];

const categorySources: Readonly<Record<string, readonly { stored: string; category?: string }[]>> =
  {
    Lead_Status: leadStatusOptions,
  };

/** Stored values of `field` whose picklist category is `category`, in option order. */
export function categoryStoredValues(field: string, category: string): readonly string[] {
  return (categorySources[field] ?? [])
    .filter((option) => option.category === category)
    .map((option) => option.stored);
}
