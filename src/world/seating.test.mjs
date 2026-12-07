import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESK_COLS, DESK_ROWS, PLAYER_DESK, SEAT_DZ, INTRO_TEACHER, INTRO_PLAYER,
  classmateDesks, seatingPlan, deskStand, deskSeat, classroomRoute, nearPlayerDesk,
} from './seating.js';

const R = 0.26; // a walking child's radius, a little under the collider
// Solid furniture in classroom.js (centre x/z, full width/depth).
const SOLIDS = [
  ...DESK_ROWS.flatMap((z) => DESK_COLS.map((x) => ({ x, z, w: 0.64, d: 0.46, what: `desk ${x},${z}` }))),
  { x: -4.4, z: -4.1, w: 1.8, d: 0.8, what: "teacher's desk" },
  { x: 0, z: -4.0, w: 0.7, d: 0.5, what: 'lectern' },
  { x: 6.7, z: 2.6, w: 0.55, d: 5.6, what: 'cubbies' },
  { x: -6.75, z: 0.3, w: 0.5, d: 11, what: 'window ledge' },
  { x: -6.3, z: 5.6, w: 0.5, d: 0.5, what: 'plant' },
];
const CHAIRS = DESK_ROWS.flatMap((z) => DESK_COLS.map((x) => ({ x, z: z + 0.44, w: 0.42, d: 0.38, what: `chair ${x},${z}` })));

function insideBox(p, b, r) {
  return Math.abs(p.x - b.x) < b.w / 2 + r && Math.abs(p.z - b.z) < b.d / 2 + r;
}
function segmentHits(a, b, box, r) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05) + 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (insideBox({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, box, r)) return true;
  }
  return false;
}

test('seating: 24 classmate desks, never the player desk, front row first', () => {
  const desks = classmateDesks();
  assert.equal(desks.length, 24);
  assert.ok(!desks.some((d) => d.x === PLAYER_DESK.x && d.z === PLAYER_DESK.z));
  assert.equal(desks[0].z, DESK_ROWS[0]);
});

test('seating: the plan is stable, unique and overflows to the back wall', () => {
  const ids = Array.from({ length: 40 }, (_, i) => `n${i}`);
  const a = seatingPlan(ids), b = seatingPlan(ids);
  assert.deepEqual([...a.entries()], [...b.entries()]);
  const desks = new Set([...a.values()].filter((p) => p.desk).map((p) => `${p.desk.x},${p.desk.z}`));
  assert.equal(desks.size, 24);
  const stands = [...a.values()].map((p) => p.stand);
  for (let i = 0; i < stands.length; i++) for (let j = i + 1; j < stands.length; j++) {
    assert.ok(Math.hypot(stands[i].x - stands[j].x, stands[i].z - stands[j].z) >= 0.6, `stand ${i} and ${j} overlap`);
  }
  for (const [id, p] of a) {
    if (!p.desk) assert.ok(p.stand.z > 5, `${id} overflow stands at the back`);
    for (const s of [...SOLIDS, ...CHAIRS]) assert.ok(!insideBox(p.stand, s, R), `${id} stands inside ${s.what}`);
    assert.ok(!nearPlayerDesk(p.stand.x, p.stand.z), `${id} stands at the player's desk`);
    // Faces the front (toward smaller z).
    assert.ok(Math.cos(p.stand.yaw) < -0.2, `${id} faces the front`);
  }
});

test('seating: the teacher and player stand apart at the front, clear of the lectern', () => {
  assert.ok(Math.hypot(INTRO_TEACHER.x - INTRO_PLAYER.x, INTRO_TEACHER.z - INTRO_PLAYER.z) >= 1.0);
  for (const p of [INTRO_TEACHER, INTRO_PLAYER]) for (const s of SOLIDS) assert.ok(!insideBox(p, s, 0.28), `front person inside ${s.what}`);
});

test('seating: aisle routes between any two places never cut through furniture', () => {
  const desks = classmateDesks();
  const places = [
    ...desks.map(deskStand), ...desks.map(deskSeat),
    { x: -3.75, z: 1.65 }, { x: 1.25, z: 5.3 }, { x: 3.75, z: 1.65 }, { x: -0.9, z: -4.55 }, { x: -1.45, z: -4.0 },
    { x: 6.1, z: -3.9 },
  ];
  let checked = 0;
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    const pts = [a, ...classroomRoute(a.x, a.z, b.x, b.z)];
    const last = pts[pts.length - 1];
    assert.ok(Math.hypot(last.x - b.x, last.z - b.z) < 1e-9, 'route ends at the goal');
    for (let i = 0; i < pts.length - 1; i++) {
      for (const s of SOLIDS) {
        // The first and last legs may start/end at a seat tucked against its own desk.
        const own = (i === 0 && insideBox(pts[0], s, R)) || (i === pts.length - 2 && insideBox(last, s, R));
        if (own) continue;
        assert.ok(!segmentHits(pts[i], pts[i + 1], s, 0.2), `route ${JSON.stringify(a)} -> ${JSON.stringify(b)} cuts ${s.what}`);
      }
    }
    checked++;
  }
  assert.ok(checked > 2000);
});

test('seating: sitting down from beside your own desk is a short walk', () => {
  for (const d of classmateDesks()) {
    const a = deskStand(d), b = deskSeat(d);
    const pts = [a, ...classroomRoute(a.x, a.z, b.x, b.z)];
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    assert.ok(len < 2.5, `desk ${d.x},${d.z}: ${len.toFixed(2)} m`);
  }
});

test('seating: a seat is behind its desk and clear of it', () => {
  for (const d of classmateDesks()) {
    const s = deskSeat(d);
    assert.equal(s.x, d.x);
    assert.ok(s.z - d.z > 0.3 && s.z - d.z <= SEAT_DZ);
  }
});
