export const DEFAULT_API_NOTICE_THRESHOLDS = [80, 100] as const;
export const MAX_API_NOTICE_THRESHOLDS = 5;

export interface ApiUsageNoticeSettings {
  enabled: boolean;
  thresholds: number[];
  recipients: string[];
}

export function validApiNoticeThresholds(values: readonly number[]): boolean {
  return (
    values.length >= 1 &&
    values.length <= MAX_API_NOTICE_THRESHOLDS &&
    new Set(values).size === values.length &&
    values.every((value) => Number.isInteger(value) && value >= 1 && value <= 100)
  );
}

export interface NoticeState {
  enabled: boolean;
  thresholds: number[];
  notified: number[];
}

export function apiUsageCrossings(state: NoticeState, before: number, used: number, limit: number) {
  const reached = (usage: number, percent: number) => usage * 100 >= limit * percent;
  const above = state.thresholds.filter((percent) => reached(used, percent));
  // Usage may have dipped since the last flush, even when this batch takes it straight back up.
  const stillAbove = (percent: number) =>
    state.notified.includes(percent) && reached(before, percent);
  const newlyReached = state.enabled ? above.filter((percent) => !stillAbove(percent)) : [];
  return { notified: state.enabled ? above : above.filter(stillAbove), newlyReached };
}
