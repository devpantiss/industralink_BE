import { TRADES } from '../../lib/catalog.js';
import { invalid } from '../../lib/errors.js';
import { resolveOther, typedName } from '../../lib/other-choice.js';

/** The work a worker typed after choosing "Other" as their trade. */
export const customTradeSchema = typedName('Write only the name of your work, like Plumber or Painter.');

/** "Machine operator" typed by hand is the same as choosing it from the list. */
function listedTrade(text: string) {
  const key = text.toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'security_guard') return 'security';
  return TRADES.find((trade) => trade === key);
}

interface TradeFields {
  trade?: string | null;
  customTrade?: string | null;
}

/** What to save for the two trade fields. */
export function resolveTrade(
  input: TradeFields,
  saved: { trade: string | null; customTrade: string | null },
): TradeFields {
  const result = resolveOther(
    { choice: input.trade, text: input.customTrade },
    { choice: saved.trade, text: saved.customTrade },
    listedTrade,
    () => invalid('Write what work you do.', 'CUSTOM_TRADE_NEEDED'),
  );
  return result ? { trade: result.choice, customTrade: result.text } : {};
}
