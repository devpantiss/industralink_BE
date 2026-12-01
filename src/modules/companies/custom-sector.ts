import { SECTOR_LABEL } from '../../lib/catalog.js';
import { invalid } from '../../lib/errors.js';
import { resolveOther, typedName } from '../../lib/other-choice.js';

/** The industry a company typed after choosing "Other". */
export const customSectorSchema = typedName('Write only the name of your industry, like Textiles or Cement.');

/** Names people type that are already in the list (our keys, labels and the apps' labels). */
const SAME_AS: Record<string, string> = {
  metals: 'metals',
  'aluminium and metals': 'metals',
  'metals and steel': 'metals',
  mining: 'mining',
  shipping: 'shipping',
  'shipping and ports': 'shipping',
  petroleum: 'petroleum',
  'oil and gas': 'petroleum',
  logistics: 'logistics',
  automotive: 'automotive',
};
const listedSector = (text: string) => {
  const key = text.toLowerCase().replace(/\s*&\s*/g, ' and ');
  return Object.hasOwn(SAME_AS, key) ? SAME_AS[key] : undefined;
};

interface SectorFields {
  sector?: string | null;
  customSector?: string | null;
}

/** What to save for the two industry fields. */
export function resolveSector(
  input: SectorFields,
  saved: { sector: string | null; customSector: string | null },
): SectorFields {
  const result = resolveOther(
    { choice: input.sector, text: input.customSector },
    { choice: saved.sector, text: saved.customSector },
    listedSector,
    () => invalid('Write your industry.', 'CUSTOM_SECTOR_NEEDED'),
  );
  return result ? { sector: result.choice, customSector: result.text } : {};
}

/** The industry as people read it: the typed one for "Other", else the list name. */
export function sectorName(company: { sector: string | null; customSector: string | null }) {
  if (company.sector === 'other' && company.customSector) return company.customSector;
  if (!company.sector) return 'Industry not set';
  return (SECTOR_LABEL as Record<string, string>)[company.sector] ?? company.sector;
}
