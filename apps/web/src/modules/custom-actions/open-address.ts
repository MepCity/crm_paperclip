import { toast } from "@/components/ui/toast";

/**
 * Opens the address the server answers. The tab is opened at once, while the click still counts
 * for the browser, and is cut off from this page before anything loads in it.
 */
export async function openAddress(
  ask: () => Promise<string>,
  options: {
    /** False when a mail or phone program is expected instead of a tab. */
    opensTab: boolean;
    texts: { failed: string; blocked: string; reason: (error: unknown) => string | null };
  },
): Promise<void> {
  const tab = options.opensTab ? window.open("about:blank", "_blank") : null;
  if (tab) tab.opener = null;
  const fail = (title: string) => {
    tab?.close();
    toast({ variant: "danger", title });
  };
  let address: string;
  try {
    address = await ask();
  } catch (error) {
    fail(options.texts.reason(error) ?? options.texts.failed);
    return;
  }
  if (/^https?:\/\//i.test(address)) {
    if (tab) tab.location.replace(address);
    // An address that comes out of a field can be a website where a mail address was expected.
    else fail(options.texts.blocked);
  } else if (/^(?:mailto|tel):/i.test(address)) {
    tab?.close();
    window.location.assign(address);
  } else fail(options.texts.failed);
}
