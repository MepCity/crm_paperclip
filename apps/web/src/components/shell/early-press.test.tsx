import { act, cleanup, screen } from "@testing-library/react";
import { createElement, useState } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { EARLY_PRESS_SCRIPT } from "./early-press";

let root: Root | undefined;
beforeAll(() => {
  // Only a browser can make trusted events; here a person's press is one with a click count.
  // biome-ignore lint/security/noGlobalEval: the script runs as the document would run it
  (0, eval)(EARLY_PRESS_SCRIPT.replaceAll("event.isTrusted", "event.detail === 1"));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  cleanup();
  document.body.replaceChildren();
});

function Counter() {
  const [presses, setPresses] = useState(0);
  return <Button onPress={() => setPresses(presses + 1)}>Pressed {presses}</Button>;
}

function draw(element = createElement(Counter)) {
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.append(container);
  return {
    container,
    hydrate: () =>
      act(async () => {
        root = hydrateRoot(container, element);
      }),
  };
}

function press(node: Element, types = ["pointerdown", "click"]) {
  for (const type of types)
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 }));
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 80)));

it("presses again, once, when the code comes after the press", async () => {
  const { hydrate } = draw();
  const button = screen.getByRole("button");
  press(button);
  press(button);
  await hydrate();
  await settle();
  expect(button.textContent).toBe("Pressed 1");
});

it("presses again when the code comes between the press and its release", async () => {
  const { hydrate } = draw();
  const button = screen.getByRole("button");
  press(button, ["pointerdown"]);
  await hydrate();
  press(button, ["click"]);
  await settle();
  expect(button.textContent).toBe("Pressed 1");
});

it("leaves links and submit buttons to the browser and forgets a press elsewhere", async () => {
  const seen = vi.fn((event: Event) => event.preventDefault());
  const { container, hydrate } = draw(
    <form>
      <a href="/next">Next</a>
      <button type="submit">Send</button>
      <Counter />
      <p>Text</p>
    </form>,
  );
  container.addEventListener("click", seen);
  press(screen.getByRole("link"));
  press(screen.getByRole("button", { name: "Send" }));
  press(screen.getByRole("button", { name: "Pressed 0" }));
  press(screen.getByText("Text"));
  await hydrate();
  await settle();
  expect(seen).toHaveBeenCalledTimes(4);
  expect(screen.getByRole("button", { name: "Pressed 0" })).toBeTruthy();
});
