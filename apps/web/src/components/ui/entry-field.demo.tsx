"use client";
import { EntryField } from "./entry-field";

export default function EntryFieldDemo() {
  return (
    <div className="flex max-w-sm flex-col gap-4">
      <EntryField name="demo-entry" label="Work email" type="email" autoComplete="off" />
      <EntryField
        name="demo-entry-secret"
        label="Secret word"
        type="password"
        autoComplete="off"
        description="At least 10 characters."
      />
      <EntryField
        name="demo-entry-error"
        label="With an error"
        autoComplete="off"
        error="Enter a value."
      />
    </div>
  );
}
