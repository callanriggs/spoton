import type { RegulationRow } from '@/lib/api';

export type PermitBadge =
  | {
      kind: 'permit';
      /** The block's own RPP area -- what the sign shows. */
      area: string;
      /** Other areas whose permits are also valid here (rpparea2/rpparea3, on blocks
       * along area boundaries -- confirmed on site for Chestnut St by Van Ness, A + M). */
      alsoAccepted: string[];
      timeLimit: TimeLimit | null;
    }
  | { kind: 'time-limit'; timeLimit: TimeLimit }
  /** Regulations exist here, but none is a permit area or a time limit. */
  | { kind: 'none' }
  /** No regulation on record for this spot at all. Many unregulated blocks really are
   * free parking, but this is also what a gap in the data looks like, so it must not
   * read as a confident "no permit required". */
  | { kind: 'no-data' };

export interface TimeLimit {
  /** "2 HR", "30 MIN" */
  label: string;
  /** "M-F 8am-6pm", when the data has it. */
  when: string | null;
}

/** RPP area codes that mean "not in an RPP area". Everything else is a real area,
 * including 'N' (Inner Richmond) -- reading 'N' as "no" told everyone in Area N they
 * needed no permit. '0' appears on two rows and isn't a real area. */
const NOT_AN_AREA = new Set(['', '0']);

function permitAreas(row: RegulationRow): string[] {
  return [row.rpparea1, row.rpparea2, row.rpparea3]
    .map((area) => area?.trim().toUpperCase() ?? '')
    .filter((area) => !NOT_AN_AREA.has(area));
}

function isTimeLimitRow(row: RegulationRow): boolean {
  return /^time limited$/i.test(row.regulation?.trim() ?? '');
}

function formatHours(hrlimit: string | undefined): string | null {
  const hours = Number(hrlimit);
  // hrlimit is "0" on rows that aren't time limits at all (no oversized vehicles,
  // government permit), so only a positive number is a real limit.
  if (!Number.isFinite(hours) || hours <= 0) return null;
  if (hours < 1) return `${Math.round(hours * 60)} MIN`;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} HR`;
}

function timeLimitOf(row: RegulationRow): TimeLimit | null {
  if (!isTimeLimitRow(row)) return null;
  const label = formatHours(row.hrlimit);
  if (!label) return null;
  const hours = row.from_time && row.to_time ? `${row.from_time}-${row.to_time}` : null;
  const when = [row.days, hours].filter(Boolean).join(' ') || null;
  return { label, when };
}

/** The one thing shown first on the "Here" screen: the posted permit zone, mirroring
 * the actual street sign (a letter) when there's RPP, or the plain time limit when
 * there's a time limit but no permit area. `regulations` are nearest first and
 * already limited to the user's side of the block. */
export function getPermitBadge(regulations: RegulationRow[]): PermitBadge {
  if (regulations.length === 0) return { kind: 'no-data' };

  const permitRow = regulations.find((r) => permitAreas(r).length > 0);
  if (permitRow) {
    const [area, ...alsoAccepted] = permitAreas(permitRow);
    return { kind: 'permit', area, alsoAccepted, timeLimit: timeLimitOf(permitRow) };
  }

  for (const row of regulations) {
    const timeLimit = timeLimitOf(row);
    if (timeLimit) return { kind: 'time-limit', timeLimit };
  }

  return { kind: 'none' };
}
