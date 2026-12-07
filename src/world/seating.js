// Classroom 5-1 layout as pure data: own desks for classmates, where they stand
// for the first-day introduction, and a small aisle route graph for walking
// between desks (DESIGN_DECISIONS 2026-12-08). No three.js; unit-tested.

export const DESK_COLS = [-5, -2.5, 0, 2.5, 5];
export const DESK_ROWS = [-2.1, -0.6, 0.9, 2.4, 3.9];
export const PLAYER_DESK = { x: -5, z: 3.9 };
/** Chair (seat) offset behind a desk, toward the back of the room. */
export const SEAT_DZ = 0.42;

// Walkable lines: the aisles between desk columns, one along the east wall
// (the window side needs none: every desk is reached from its right) and the
// open lanes across the front and the back of the room.
export const AISLES = [-3.75, -1.25, 1.25, 3.75, 5.95];
export const FRONT_Z = -3.2;
export const BACK_Z = 5.2;
// Aisle stops level with each row, beside the desks.
const ROW_STOPS = DESK_ROWS.map((z) => z + 0.3);
const LEVELS = [FRONT_Z, ...ROW_STOPS, BACK_Z];

/** Where the class faces during the introduction (between teacher and player). */
export const INTRO_FOCUS = { x: 0.45, z: -3.5 };
export const INTRO_TEACHER = { x: -0.15, z: -3.42, yaw: 0 };
export const INTRO_PLAYER = { x: 1.05, z: -3.42, yaw: 0 };

/** The player's desk and seat are never a classmate's destination. */
export const PLAYER_KEEP_OUT = { x: PLAYER_DESK.x, z: PLAYER_DESK.z + 0.25, r: 0.95 };

/** Desks classmates can own, front row first, left to right. */
export function classmateDesks() {
  const out = [];
  for (const z of DESK_ROWS) for (const x of DESK_COLS) {
    if (x === PLAYER_DESK.x && z === PLAYER_DESK.z) continue;
    out.push({ x, z });
  }
  return out;
}

export function yawToward(fx, fz, tx, tz) { return Math.atan2(tx - fx, tz - fz); }

/** Standing place in the aisle right beside a desk (起立), facing the front. */
export function deskStand(desk) {
  const x = desk.x + 0.62, z = desk.z + 0.3;
  return { x, z, yaw: yawToward(x, z, INTRO_FOCUS.x, INTRO_FOCUS.z) };
}

/** Seat position behind a desk (matches the classroom's desk spots). */
export function deskSeat(desk) { return { x: desk.x, z: desk.z + SEAT_DZ - 0.02, yaw: Math.PI }; }

/**
 * Seating plan from class order. Every classmate gets the same desk on every
 * load. Past the desks, classmates stand along the back wall during the
 * introduction and have no desk.
 * @returns Map id -> { index, desk|null, stand: {x,z,yaw} }
 */
export function seatingPlan(npcIds) {
  const desks = classmateDesks();
  const plan = new Map();
  npcIds.forEach((id, i) => {
    if (i < desks.length) {
      plan.set(id, { index: i, desk: desks[i], stand: deskStand(desks[i]) });
    } else {
      const k = i - desks.length;
      const x = -5.4 + (k % 16) * 0.72, z = 5.55;
      plan.set(id, { index: i, desk: null, stand: { x, z, yaw: yawToward(x, z, INTRO_FOCUS.x, INTRO_FOCUS.z) } });
    }
  });
  return plan;
}

// Ties (a seat halfway between two aisles) go to the right-hand aisle: the
// side where every classmate stands beside their desk.
function nearestAisle(x) {
  const bx = x + 0.05;
  let best = 0;
  for (let i = 1; i < AISLES.length; i++) if (Math.abs(AISLES[i] - bx) < Math.abs(AISLES[best] - bx)) best = i;
  return best;
}
function nearestLevel(z) {
  let best = 0;
  for (let i = 1; i < LEVELS.length; i++) if (Math.abs(LEVELS[i] - z) < Math.abs(LEVELS[best] - z)) best = i;
  return best;
}

/**
 * Waypoints from (ax, az) to (bx, bz): step into the nearest aisle, walk along
 * it, cross at the front or the back lane (whichever is shorter), walk down
 * the goal's aisle and step out. The start point is not included.
 */
export function classroomRoute(ax, az, bx, bz) {
  const ia = nearestAisle(ax), ib = nearestAisle(bx);
  const za = LEVELS[nearestLevel(az)], zb = LEVELS[nearestLevel(bz)];
  const xa = AISLES[ia], xb = AISLES[ib];
  const pts = [];
  const push = (x, z) => {
    const last = pts[pts.length - 1] || { x: ax, z: az };
    if (Math.hypot(last.x - x, last.z - z) > 0.05) pts.push({ x, z });
  };
  push(xa, za);
  if (ia !== ib) {
    const viaFront = Math.abs(za - FRONT_Z) + Math.abs(zb - FRONT_Z);
    const viaBack = Math.abs(za - BACK_Z) + Math.abs(zb - BACK_Z);
    const lane = viaFront <= viaBack ? FRONT_Z : BACK_Z;
    push(xa, lane);
    push(xb, lane);
  }
  push(xb, zb);
  push(bx, bz);
  return pts;
}

/** Is (x, z) too close to the player's desk or seat? */
export function nearPlayerDesk(x, z) {
  return Math.hypot(x - PLAYER_KEEP_OUT.x, z - PLAYER_KEEP_OUT.z) < PLAYER_KEEP_OUT.r;
}
