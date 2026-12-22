import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { FreshQueryClient } from "./fresh-query-client";

afterEach(cleanup);

function setup() {
  const answers: ((value: string) => void)[] = [];
  const client = new FreshQueryClient();
  const load = () => new Promise<string>((resolve) => answers.push(resolve));
  function List() {
    const { data, isError } = useQuery({ queryKey: ["list"], queryFn: load });
    return <p>{isError ? "error" : (data ?? "loading")}</p>;
  }
  render(
    <QueryClientProvider client={client}>
      <List />
    </QueryClientProvider>,
  );
  return { answers, client };
}

test("a change during the first load is followed by a new read, and the old answer is dropped", async () => {
  const { answers, client } = setup();
  let settled = false;
  await act(async () => {
    void client.invalidateQueries({ queryKey: ["list"] }).then(() => {
      settled = true;
    });
  });
  expect(answers).toHaveLength(2);
  await act(async () => answers[0]?.("before the change"));
  expect(screen.getByText("loading")).toBeTruthy();
  await act(async () => answers[1]?.("after the change"));
  expect(await screen.findByText("after the change")).toBeTruthy();
  expect(settled).toBe(true);
});

test("an invalidation that reads nothing again leaves the first load alone", async () => {
  const { answers, client } = setup();
  await act(async () => client.invalidateQueries({ queryKey: ["list"], refetchType: "none" }));
  expect(answers).toHaveLength(1);
  await act(async () => answers[0]?.("first answer"));
  expect(await screen.findByText("first answer")).toBeTruthy();
});
