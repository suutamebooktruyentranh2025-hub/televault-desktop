export const BASE_MAX_CONCURRENT = 5;
export const HARD_MAX_CONCURRENT = 20;

/**
 * Build selectable transfer concurrency options that scale dynamically with
 * the number of enabled upload bots (up to a safe hard ceiling).
 *
 * @param {{ enabledBotCount?: number, currentValue?: number, baseMax?: number, hardMax?: number }} [opts]
 * @returns {{ maxOption: number, dynamicMax: number, options: Array<{ value: string, label: string }> }}
 */
export function buildConcurrentTransferOptions({
  enabledBotCount = 0,
  currentValue = 2,
  baseMax = BASE_MAX_CONCURRENT,
  hardMax = HARD_MAX_CONCURRENT,
} = {}) {
  const bots = Math.max(0, Math.floor(Number(enabledBotCount) || 0));
  const current = Math.max(1, Math.floor(Number(currentValue) || 1));
  const dynamicMax = Math.min(hardMax, Math.max(baseMax, bots));
  const maxOption = Math.min(hardMax, Math.max(dynamicMax, current));
  return {
    maxOption,
    dynamicMax,
    options: Array.from({ length: maxOption }, (_, i) => ({
      value: String(i + 1),
      label: String(i + 1),
    })),
  };
}
