/** Runs every part of a recovery pass in turn; one that fails is reported and stops no other. */
export async function runEach(
  parts: Readonly<Record<string, () => Promise<unknown>>>,
): Promise<void> {
  for (const [name, work] of Object.entries(parts)) {
    try {
      await work();
    } catch (error) {
      console.error(`automation: ${name} failed`, error);
    }
  }
}
