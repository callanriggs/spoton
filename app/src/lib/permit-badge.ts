import type { RegulationRow } from '@/lib/api';

export type PermitBadge =
  | { kind: 'permit'; letter: string }
  | { kind: 'time-limit'; hours: string }
  | { kind: 'none' };

/** The one thing shown first on the "Here" screen: the posted permit zone, mirroring
 * the actual street sign (a letter) when there's RPP, or the plain time limit when
 * there's a regulation but no permit requirement. */
export function getPermitBadge(regulations: RegulationRow[]): PermitBadge {
  const permitRow = regulations.find((r) => r.rpparea1 && r.rpparea1 !== 'N');
  if (permitRow) return { kind: 'permit', letter: permitRow.rpparea1 };

  const timeLimitRow = regulations.find((r) => r.hrlimit);
  if (timeLimitRow) return { kind: 'time-limit', hours: timeLimitRow.hrlimit };

  return { kind: 'none' };
}
