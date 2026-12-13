export const RANGES = ["15m", "1h", "6h", "24h", "7d"] as const;
export type RangeName = (typeof RANGES)[number];

export function isRange(value: string | null): value is RangeName {
  return value !== null && (RANGES as readonly string[]).includes(value);
}
