// src/components/board/boardIds.ts
//
// Encoding/decoding for the draggable and droppable IDs used across the board.
// Never hand-assemble these strings elsewhere — always go through these helpers.
//
// Droppables: one per site and day (`${projectId}-${day}`), one per absence
// row and day (`absent:${kind}-${day}`) and one pool per day (`pool-${day}`).
// Draggables: one per segment or free gap of a person's day, identified by
// where it starts (`${employeeId}::${day}::${startMin}`) — a segment and a gap can't start at the same minute, so this is unique.
//
// Relative imports (not the "~/..." alias) so this module can be loaded directly
// by `node --experimental-strip-types` in tests.
import { DAYS } from "../../lib/constants.ts";
import { ABSENCE_KINDS, type AbsenceKind } from "../../lib/daySegments.ts";

export const getDraggableId = (employeeId: string, day: string, startMin: number) =>
  `${employeeId}::${day}::${startMin}`;

export const parseFromDraggableId = (id: string): { employeeId: string; day: string; startMin: number } => {
  const [employeeId = "", day = "", start = "0"] = id.split("::");
  return { employeeId, day, startMin: Number(start) || 0 };
};

export const siteDroppableId = (projectId: string, day: string) => `${projectId}-${day}`;
export const poolDroppableId = (day: string) => `pool-${day}`;

// The absence rows under the sites (school · sick · vacation): dropping there
// marks that span absent.
const ABSENT_PREFIX = "absent:";
export const absenceDroppableId = (kind: AbsenceKind, day: string) => `${ABSENT_PREFIX}${kind}-${day}`;

/** The absence row of a droppable, or null for a site or the pool. */
export const getAbsenceFromDroppableId = (droppableId: string): AbsenceKind | null => {
  if (!droppableId.startsWith(ABSENT_PREFIX)) return null;
  const rest = droppableId.slice(ABSENT_PREFIX.length);
  return ABSENCE_KINDS.find((k) => rest.startsWith(`${k}-`)) ?? null;
};

export const getDayFromDroppableId = (droppableId: string): string => {
  if (droppableId.startsWith("pool-")) return droppableId.slice("pool-".length);
  return DAYS.find((day) => droppableId.endsWith(`-${day}`)) ?? "";
};

/** The site of a droppable, or null for the pool. */
export const getProjectIdFromDroppableId = (droppableId: string): string | null => {
  if (droppableId.startsWith("pool-") || droppableId.startsWith(ABSENT_PREFIX)) return null;
  const day = DAYS.find((d) => droppableId.endsWith(`-${d}`));
  if (!day) return null;
  return droppableId.slice(0, -(day.length + 1));
};
