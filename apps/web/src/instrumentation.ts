/** Runs once per server process, before the first request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installApplicationRecordPersistence } = await import("./lib/record-persistence");
    installApplicationRecordPersistence();
    // Rules, reminders, repeating activities, cadences and journeys; `next dev` and `next start` alike.
    if (process.env.CRM_AUTOMATION !== "off") {
      const { startAutomation } = await import("./server/automation/runtime");
      startAutomation();
      const { startAutomationClock } = await import("./lib/automation");
      startAutomationClock();
    }
  }
}
