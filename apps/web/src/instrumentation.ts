/** Runs once per server process, before the first request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installApplicationRecordPersistence } = await import("./lib/record-persistence");
    installApplicationRecordPersistence();
    const { startAutomationClock } = await import("./lib/automation");
    startAutomationClock();
  }
}
