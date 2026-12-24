import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { Link } from "./link";

/** What each link told the router about fetching its target ahead. */
const asked = vi.hoisted(() => [] as [string, unknown][]);
vi.mock("next/link", async (original) => {
  const actual = await original<typeof import("next/link")>();
  return {
    ...actual,
    default: (props: Parameters<typeof actual.default>[0]) => {
      asked.push([String(props.href), props.prefetch]);
      return <actual.default {...props} />;
    },
  };
});

afterEach(cleanup);

test("Link renders an anchor to its target for every variant", () => {
  render(
    <>
      <Link href="/text">Text link</Link>
      <Link href="/records/1" variant="body">
        Body link
      </Link>
      <Link href="/primary" variant="primary">
        Primary link
      </Link>
      <Link href="/secondary" variant="secondary">
        Secondary link
      </Link>
      <Link href="/ghost" variant="ghost">
        Ghost link
      </Link>
      <Link href="/danger" variant="danger">
        Danger link
      </Link>
    </>,
  );

  const targets: Record<string, string> = {
    "Text link": "/text",
    "Body link": "/records/1",
    "Primary link": "/primary",
    "Secondary link": "/secondary",
    "Ghost link": "/ghost",
    "Danger link": "/danger",
  };
  for (const [name, href] of Object.entries(targets)) {
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  }
});

test("Link takes keyboard focus and marks it as visible", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Link href="/one">First</Link>
      <Link href="/two">Second</Link>
    </>,
  );

  await user.tab();
  const first = screen.getByRole("link", { name: "First" });
  expect(document.activeElement).toBe(first);
  expect(first.getAttribute("data-focus-visible")).toBe("true");
});

test("Link in the disabled state renders no anchor and ignores presses", async () => {
  const user = userEvent.setup();
  let presses = 0;
  render(
    <Link href="/nowhere" isDisabled onPress={() => presses++}>
      Disabled link
    </Link>,
  );

  // React Aria keeps the link role on a span so the disabled state is announced.
  const element = screen.getByRole("link", { name: "Disabled link" });
  expect(element.tagName).toBe("SPAN");
  expect(element.getAttribute("aria-disabled")).toBe("true");
  expect(element.getAttribute("data-disabled")).toBe("true");

  await user.click(element);
  expect(presses).toBe(0);
});

test("Rail and icon links retain destinations, current page semantics and keyboard focus", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Link href="/home" variant="rail" aria-current="page">
        Home
      </Link>
      <Link href="/child" variant="railNested">
        Child
      </Link>
      <Link href="/settings" variant="icon" aria-label="Settings">
        Settings
      </Link>
    </>,
  );
  const home = screen.getByRole("link", { name: "Home" });
  expect(home.getAttribute("aria-current")).toBe("page");
  expect(home.getAttribute("href")).toBe("/home");
  await user.tab();
  expect(document.activeElement).toBe(home);
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Child" }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Settings" }));
});

test("Link with laterModule renders active appearance without anchor, takes focus, and ignores presses", async () => {
  const user = userEvent.setup();
  let presses = 0;
  render(
    <Link href="/leads/detail" laterModule="M3" onPress={() => presses++}>
      Later Detail
    </Link>,
  );

  const link = screen.getByRole("link", { name: "Later Detail" });
  expect(link.tagName).toBe("SPAN");
  expect(link.hasAttribute("href")).toBe(false);
  expect(link.getAttribute("aria-disabled")).toBe("true");
  expect(link.getAttribute("data-later-module")).toBe("M3");
  expect(link.getAttribute("title")).toBe("Not available in this CRM yet.");
  expect(link.hasAttribute("data-disabled")).toBe(false);
  expect(link.classList.contains("opacity-50")).toBe(false);
  expect(link.classList.contains("cursor-not-allowed")).toBe(false);

  // Focus and keyboard
  link.focus();
  expect(document.activeElement).toBe(link);
  await user.keyboard("{Enter}");
  expect(presses).toBe(0);
  await user.keyboard(" ");
  expect(presses).toBe(0);

  // Click does not navigate or trigger onPress
  await user.click(link);
  expect(presses).toBe(0);
});

test("Link asks for its target ahead only when somebody turns to it, or as it is told", async () => {
  asked.length = 0;
  const user = userEvent.setup();
  render(
    <>
      <Link href="/usual">Usual</Link>
      <Link href="/never" prefetch={false}>
        Never
      </Link>
      <Link href="/always" prefetch>
        Always
      </Link>
    </>,
  );
  const last = () => Object.fromEntries(asked);
  expect(last()).toEqual({ "/usual": false, "/never": false, "/always": true });
  await user.hover(screen.getByRole("link", { name: "Usual" }));
  await user.hover(screen.getByRole("link", { name: "Never" }));
  expect(last()).toEqual({ "/usual": undefined, "/never": false, "/always": true });
});
