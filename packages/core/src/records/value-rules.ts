/** Allowed range of a coordinate field, by its API name (`Latitude`, `Billing_Longitude`, ...). */
export function coordinateRange(apiName: string): number | undefined {
  if (/(?:^|_)Latitude$/.test(apiName)) return 90;
  if (/(?:^|_)Longitude$/.test(apiName)) return 180;
  return undefined;
}
