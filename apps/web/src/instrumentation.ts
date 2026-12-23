/** Runs once per server process, before the first request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installApplicationRecordPersistence } = await import("./lib/record-persistence");
    const recover = installApplicationRecordPersistence();
    const { schemaGate } = await import("@crm/core/schema-gate");
    const automation =
      process.env.CRM_AUTOMATION === "off"
        ? undefined
        : await import("./server/automation/runtime");
    // Nothing works in the background on a database that lacks migrations of this version: it
    // would fail there, and failures of runs are final. It starts as soon as they are applied.
    await schemaGate().whenReady(() => {
      recover();
      // Rules, reminders, repeating activities, cadences and journeys; `next dev` and `next start`.
      automation?.startAutomation();
    });
  }
}
