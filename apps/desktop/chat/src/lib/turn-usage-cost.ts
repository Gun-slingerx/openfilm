/** A uniform user-supplied reference tariff, not a provider bill or subscription charge. */
export function estimateUsageCost(
  usage: { input: number; cached: number; output: number; requests: number; partial: boolean; reportedCost: number | null } | null,
  rates?: { input: number | null; output: number | null; cached: number | null } | null,
): number | null {
  if (!usage || !usage.requests || usage.partial) return null;
  if (usage.reportedCost != null) return usage.reportedCost;
  if (!rates || !Object.values(rates).every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return null;
  return ((usage.input - usage.cached) * rates.input! + usage.cached * rates.cached! + usage.output * rates.output!) / 1_000_000;
}
