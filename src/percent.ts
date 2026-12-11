/** Decimal places of every percentage GenoPilot shows, such as 66.67%. */
export const PERCENT_DECIMALS = 2;

/** A fraction of one as a percentage with `PERCENT_DECIMALS` places, such as 0.6667 as 66.67%. */
export function formatPercent(fraction: number): string {
  return `${(fraction * 100).toFixed(PERCENT_DECIMALS)}%`;
}
