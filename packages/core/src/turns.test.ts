import { expect, it } from "vitest";
import { turnTaker } from "./turns";

it("lets other work in during a long loop and does not wait in a short one", async () => {
  const short = turnTaker(1_000);
  expect(short()).toBeUndefined();
  let served = 0;
  const timer = setInterval(() => served++, 1);
  const turn = turnTaker(5);
  const end = performance.now() + 100;
  while (performance.now() < end) {
    const wait = turn();
    if (wait) await wait;
  }
  clearInterval(timer);
  expect(served).toBeGreaterThan(3);
});
