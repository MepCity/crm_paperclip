type Refused = { status: "error"; message?: string; fieldErrors?: Record<string, string[]> };
type Answer<T> = ({ status: "success" } & T) | Refused;

async function ask<T>(input: object): Promise<Answer<T>> {
  const response = await fetch("/api/account/second-factor", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (response.status === 401) window.location.reload();
  return (await response.json()) as Answer<T>;
}

export type SecondFactorAnswer = Answer<object>;
export const beginSecondFactor = (password: string) =>
  ask<{ secret: string; uri: string }>({ step: "begin", password });
export const finishSecondFactor = (code: string) =>
  ask<{ codes: string[] }>({ step: "finish", code });
export const newRecoveryCodes = (password: string, code: string) =>
  ask<{ codes: string[] }>({ step: "renew", password, code });
export const turnOffSecondFactor = (password: string, code: string) =>
  ask<object>({ step: "off", password, code });
