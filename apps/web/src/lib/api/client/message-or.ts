/** The server refused a request without a sentence for the person. */
export class NoMessageError extends Error {
  constructor(status: number) {
    super(`Request failed: ${status}`);
    this.name = "NoMessageError";
  }
}

/**
 * The sentence of the server, which is in the person's language, or `fallback`. A lost connection
 * is a TypeError with an English text of the browser, so it gets the fallback as well.
 */
export function messageOr(error: unknown, fallback: string): string {
  const told =
    error instanceof Error && !(error instanceof NoMessageError) && !(error instanceof TypeError);
  return told && error.message ? error.message : fallback;
}
