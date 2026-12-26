/** Allowed range of a coordinate field, by its API name (`Latitude`, `Billing_Longitude`, ...). */
export function coordinateRange(apiName: string): number | undefined {
  if (/(?:^|_)Latitude$/.test(apiName)) return 90;
  if (/(?:^|_)Longitude$/.test(apiName)) return 180;
  return undefined;
}

/** Stored record addresses allow Unicode letters. Outgoing mail validates its own addresses. */
export function isEmailAddress(value: string): boolean {
  return /^[\p{L}0-9.!#$%&'*+/=?^_`{|}~-]+@[\p{L}0-9](?:[\p{L}0-9-]{0,61}[\p{L}0-9])?(?:\.[\p{L}0-9](?:[\p{L}0-9-]{0,61}[\p{L}0-9])?)+$(?![\s\S])/u.test(
    value,
  );
}
