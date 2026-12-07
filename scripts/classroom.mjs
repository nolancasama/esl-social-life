// First-day classroom (DESIGN_DECISIONS 2026-12-08), through the real game:
// the welcome formation (only the teacher and player at the front, everyone
// beside their own desk facing them, nobody overlapping), the walk back to
// ordinary places, lively ambient behaviour, the player's desk marker and
// highlight, and that a reload neither replays the formation nor the marker.
// Hooks only read state (window.__esl.classroom) and move the player.
import { launch, harness } from './lib.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = process.env.BASE || 'http://localhost:5173';
const out = process.env.SHOTS_DIR;
if (!out) throw new Error('Set SHOTS_DIR to a directory outside the repository.');
const repo = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const rel = path.relative(repo, path.resolve(out));
if (!rel || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))) throw new Error('SHOTS_DIR must be outside the repository.');
// Deliberately wrong expectation for the harness trust proof.
const BROKEN = process.env.CLASSROOM_HARNESS_BROKEN_ASSERTION === '1';

const { browser, page } = await launch();
const H = harness(page, out);
const { log, shot, sleep, pump, expect } = H;
const ev = (fn, arg) => page.evaluate(fn, arg);
const snap = () => ev(() => JSON.parse(JSON.stringify(window.__esl.classroom)));
const precondition = async (label, predicate, arg, timeout = 30000) => {
  try { await page.waitForFunction(predicate, arg, { timeout }); }
  catch { throw new Error(`HARNESS_PRECONDITION_FAILED: ${label}`); }
};
const angle = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); };
const PLAYER_SEAT = { x: -5, z: 4.15 };

function minGap(people) {
  let m = Infinity, pair = null;
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const d = Math.hypot(people[i].x - people[j].x, people[i].z - people[j].z);
    if (d < m) { m = d; pair = [people[i].id, people[j].id]; }
  }
  return { m, pair };
}

try {
  await page.goto(base + '/?autostart=sample&name=Mika');
  await precondition('welcome formation', () => window.__esl?.classroom?.phase === 'intro' && window.__esl.mode === 'talk' && document.querySelector('.dlg-panel') && getComputedStyle(document.querySelector('.dlg-panel')).display !== 'none');
  await sleep(800);
  // ---------------------------------------------------------------- formation
  let S = await snap();
  const kids = S.actors.filter((a) => !a.special);
  log('classmates present', kids.length);
  expect(kids.length >= 6, 'a class is present for the welcome');
  const front = S.actors.filter((a) => a.z < -2.6).map((a) => a.special || a.id);
  expect(front.length === 1 && front[0] === 'teacher', `only the teacher stands at the front with the player (front: ${front.join(',')})`);
  expect(S.player.z < -2.6, 'the player stands at the front');
  const far = kids.filter((a) => Math.hypot(a.x - a.stand.x, a.z - a.stand.z) > 0.9);
  expect(!far.length, `every classmate stands at their own desk place (${far.map((a) => a.id).join(',') || 'all'})`);
  const desks = kids.filter((a) => a.deskIndex !== null).map((a) => a.deskIndex);
  expect(new Set(desks).size === desks.length, 'no two classmates share a desk');
  const away = kids.filter((a) => angle(a.yaw, Math.atan2(S.focus.x - a.x, S.focus.z - a.z)) > (35 * Math.PI) / 180);
  expect(!away.length, `every classmate faces the teacher and player (${away.map((a) => a.id).join(',') || 'all'})`);
  const gap = minGap([...S.actors, { id: 'player', ...S.player }]);
  expect(gap.m >= 0.55, `nobody overlaps during the welcome (closest ${gap.m.toFixed(2)} m: ${gap.pair})`);
  expect(!kids.some((a) => a.walking) && !kids.some((a) => a.mode === 'chat'), 'no ordinary chatting or walking during the welcome');
  await shot('intro-formation');
  await page.keyboard.press('Space');
  await sleep(700);
  await shot('intro-class-reaction');

  // ---------------------------------------------------------------- release
  expect(await pump(() => ev(() => window.__esl.welcomeDone && window.__esl.mode === 'explore'), { label: 'welcome', max: 80 }), 'welcome finished');
  await sleep(1200);
  S = await snap();
  expect(S.phase === 'life' && S.welcomed, 'the class is released after the welcome');
  expect(S.actors.filter((a) => !a.special).some((a) => a.walking), 'classmates walk to their places (no teleport)');
  await shot('after-welcome-walking');
  let sawPairOrGroup = false, sawWalk = false, sawTeacher = false;
  const fdPair = await ev(() => [window.__esl.world.save.firstFriend, window.__esl.world.save.introNpc]);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    S = await snap();
    const k = S.actors.filter((a) => !a.special);
    if (k.some((a) => ['pair', 'group', 'visit'].includes(a.activity) && a.mode === 'chat' && !fdPair.includes(a.id))) sawPairOrGroup = true;
    if (k.some((a) => a.walking && a.activity !== 'intro')) sawWalk = true;
    if (k.some((a) => a.activity === 'teacher')) sawTeacher = true;
  }
  expect(sawPairOrGroup, 'classmates talk in pairs or groups');
  expect(sawWalk, 'classmates keep walking between activities');
  log('saw a teacher visit', sawTeacher);
  await shot('classroom-life');
  // Everyone standing or sitting (not mid-walk) is in a sensible place.
  S = await snap();
  const still = S.actors.filter((a) => !a.walking);
  const blocked = await ev((ids) => {
    const g = window.__esl;
    return g.npcs.actors.filter((a) => ids.includes(a.npc.id) && a.mode !== 'sit' && !g.scene.collision.isFree(a.char.root.position.x, a.char.root.position.z, 0.15)).map((a) => a.npc.id);
  }, still.map((a) => a.id));
  expect(!blocked.length, `nobody stands inside furniture (${blocked.join(',') || 'none'})`);
  expect(!S.actors.some((a) => !a.special && Math.hypot(a.x - PLAYER_SEAT.x, a.z - PLAYER_SEAT.z) < 0.6), "nobody takes the player's seat");
  const g2 = minGap(still);
  expect(g2.m >= 0.45, `nobody overlaps (closest ${g2.m.toFixed(2)} m: ${g2.pair})`);

  // ---------------------------------------------------------------- my desk
  expect(S.markerVisible && !S.deskFound, 'the first-day marker shows over the player desk');
  const goal = await ev(() => window.__esl.hud.currentGoal());
  log('goal', goal?.en, goal?.ja);
  await ev(() => { const g = window.__esl; g.player.place(-3.95, 4.45, -Math.PI / 2); });
  await sleep(500);
  S = await snap();
  expect(S.deskHighlighted, 'the desk is highlighted in interaction range');
  await shot('my-desk-in-range');
  await ev(() => { const g = window.__esl; g.useInteract(g.scene.interact.find((i) => i.id === 'myDesk')); });
  expect(await pump(() => ev(() => window.__esl.mode === 'explore' && window.__esl.world.period === 0), { prefer: ['Not yet.'], label: 'desk', max: 20 }), 'chose not to start class yet');
  S = await snap();
  expect(S.deskFound && !S.markerVisible, 'using the desk removes the marker');

  // ---------------------------------------------------------------- reload
  await ev(() => window.__esl.save(true));
  await page.reload();
  await page.waitForSelector('.profile:not(.new)', { timeout: 30000 });
  await page.locator('.profile:not(.new)').first().click();
  await precondition('reloaded into the classroom', () => window.__esl?.sceneId === 'classroom' && window.__esl.mode === 'explore');
  await sleep(800);
  S = await snap();
  expect(S.phase !== 'intro' && S.welcomed, 'a reload does not replay the welcome formation');
  expect(BROKEN ? S.markerVisible : !S.markerVisible, 'the marker stays gone after a reload');
  expect(await ev(() => window.__esl.welcomeDone === true), 'welcomeDone is set after a reload');
  log('classroom summary', { shots: out });
} finally { await browser.close(); }
if (H.errors.length) { console.error('CLASSROOM CHECKS FAILED:', H.errors.join('; ')); process.exit(1); }
console.log('CLASSROOM CHECKS PASSED');
