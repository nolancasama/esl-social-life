// Classroom life (DESIGN_DECISIONS 2026-12-08): the first-day introduction
// formation, the walk back to ordinary places afterwards, and light ambient
// behaviour before class (pairs, small groups, own desks, visiting a seated
// friend, talking to the teacher). Movement follows the aisle route graph in
// world/seating.js; there is no general pathfinding.
//
// Cost: one scheduler decision every 3–6 s and a few comparisons per actor per
// frame. No allocation in the per-frame path except when a walk starts.

import { MORNING } from '../world/time.js';
import {
  seatingPlan, deskSeat, classroomRoute, nearPlayerDesk, yawToward,
  INTRO_TEACHER, INTRO_FOCUS,
} from '../world/seating.js';

const WALK_SPEED = 1.6;
// While walking, a classmate's own collider shrinks so two walkers can pass
// in an aisle; people standing or sitting keep their full size.
const SLIM_R = 0.12, FULL_R = 0.3;
// Share of the class that meets friends right after the welcome; the rest sit down.
const RELEASE_SOCIAL = 0.4;
const MAX_WALKERS = 3;
const TEACHER_VISIT = [{ x: -0.95, z: -4.5 }, { x: -1.5, z: -3.95 }];
const FIRST_DAY_CHAT = { x: -2.5, z: 5.25 };
const ACTS = [['pair', 3], ['group', 2], ['sit', 2], ['stand', 1], ['visit', 1], ['teacher', 1]];

const rand = (a, b) => a + Math.random() * (b - a);

export class ClassroomLife {
  constructor(npcs) {
    this.npcs = npcs;
    this.t = 0;
    this.next = 2;
    this._plan = null;
    this._planKey = '';
    this.phase = 'none';
  }

  get game() { return this.npcs.game; }
  get world() { return this.npcs.game.world; }

  /** Only in homeroom before class. */
  get active() { return this.game.sceneId === 'classroom' && this.world.schoolTime; }

  /** First day, first morning, before the welcome has run. */
  get introPending() {
    const w = this.world;
    return w.save.flags.fd === 'start' && w.day === 0 && w.period === MORNING && !w.save.flags.welcomed;
  }

  plan() {
    const ids = this.world.npcs.map((n) => n.id);
    const key = ids.join('|');
    if (key !== this._planKey) { this._plan = seatingPlan(ids); this._planKey = key; }
    return this._plan;
  }

  seatFor(id) {
    const p = this.plan().get(id);
    return p?.desk ? deskSeat(p.desk) : null;
  }

  // ------------------------------------------------------------ introduction
  /** Place the class for the welcome: everyone beside their own desk, facing the front. */
  placeIntro(present, spawnTeacher) {
    this.phase = 'intro';
    const t = spawnTeacher(INTRO_TEACHER.x, INTRO_TEACHER.z, INTRO_TEACHER.yaw);
    if (t) t.intro = true;
    for (const e of present) {
      const p = this.plan().get(e.n.id);
      if (!p) continue;
      const a = this.npcs._spawn(e, p.stand.x, p.stand.z, p.stand.yaw, 'stand');
      a.intro = true;
      a.mode = 'intro';
    }
  }

  /** After the welcome: classmates walk (never teleport) to ordinary places. */
  releaseIntro() {
    if (this.phase !== 'intro') return;
    this.phase = 'life';
    const w = this.world;
    const actors = this.npcs.actors;
    const teacher = actors.find((a) => a.special === 'teacher');
    if (teacher) {
      teacher.intro = false;
      const s = this.game.scene.teacherSpot;
      teacher.home = { x: s.x, z: s.z, yaw: s.yaw };
      teacher.life = { act: 'teacher', until: Infinity, delay: 0.3, path: [{ x: -0.8, z: -3.5 }, { x: -0.8, z: -4.6 }, { x: s.x, z: s.z }], dest: { x: s.x, z: s.z, yaw: s.yaw, mode: 'stand' } };
    }
    const kids = actors.filter((a) => a.intro && !a.special);
    for (const a of kids) { a.intro = false; a.mode = 'stand'; a.life = { act: 'intro', until: 0, delay: 0, path: null, dest: null }; }
    // The first-day pair goes to their chat spot at the back (the friend waves "Over here!").
    const pair = [w.save.firstFriend, w.save.introNpc].map((id) => kids.find((a) => a.npc.id === id)).filter(Boolean);
    pair.forEach((a, i) => {
      const x = FIRST_DAY_CHAT.x + (i ? 0.55 : -0.55);
      this._go(a, { x, z: FIRST_DAY_CHAT.z, yaw: i ? -Math.PI / 2 : Math.PI / 2, mode: 'chat', center: FIRST_DAY_CHAT }, 'firstday', 0.2 + i * 0.3, Infinity);
    });
    // Everyone else, staggered: some meet friends, most sit down at their desk.
    const rest = kids.filter((a) => !pair.includes(a)).sort(() => Math.random() - 0.5);
    const socialMax = Math.round(rest.length * RELEASE_SOCIAL);
    const social = () => rest.filter((o) => ['pair', 'group'].includes(o.life.act)).length;
    rest.forEach((a, i) => {
      if (a.life.dest) return; // already pulled into someone's group
      const delay = 0.4 + i * 0.3;
      const room = socialMax - social();
      const ok = room >= 2 && this._assign(a, { only: room >= 3 ? ['pair', 'group'] : ['pair'], delay, force: true });
      if (!ok) this._toDesk(a, delay);
    });
  }

  // ------------------------------------------------------------ ordinary entry
  /** Ordinary classroom mornings: everyone already placed starts with a short staggered timer. */
  adoptPlaced() {
    if (!this.active || this.phase === 'intro') return;
    this.phase = 'life';
    for (const a of this.npcs.actors) {
      if (a.special || a.plan || a.life) continue;
      a.life = { act: a.mode, until: this.t + rand(4, 24), delay: 0, path: null, dest: { x: a.home.x, z: a.home.z, yaw: a.home.yaw, mode: a.mode, center: a.center } };
    }
  }

  reset() { this.phase = 'none'; this.next = 2; }

  // ------------------------------------------------------------ per frame
  update(dt) {
    if (this.game.sceneId !== 'classroom') return;
    this.t += dt;
    for (const a of this.npcs.actors) {
      const L = a.life;
      if (!L) continue;
      if (this._held(a)) {
        if (L.path) L.path = null;
        L.held = true;
        if (L.slim) { L.slim = false; if (!a.hiddenForActivity) a.collider.r = FULL_R; }
        continue;
      }
      if (L.held) {
        // Back from a conversation or a soft approach: finish the trip properly.
        L.held = false;
        if (L.dest && !this._at(a, L.dest)) { a.walk = null; L.path = this._route(a, L.dest); }
      }
      if (L.delay > 0) { L.delay -= dt; continue; }
      if (L.path && !a.walk) {
        if (L.path.length) {
          const p = L.path.shift();
          if (a.char.base === 'sit') a.char.setBase('idle');
          a.char.stopGesture();
          a.walk = { x: p.x, z: p.z, speed: WALK_SPEED, t: 0, resolve: null };
          a.collider.r = SLIM_R;
          L.slim = true;
        } else {
          L.path = null;
          L.slim = false;
          a.collider.r = FULL_R;
          this._arrive(a);
        }
      }
    }
    if (!this.active || this.phase !== 'life' || this.game.mode !== 'explore') return;
    this._teacherNods(dt);
    this.next -= dt;
    if (this.next > 0) return;
    this.next = rand(3, 6);
    if (this.walkers() >= MAX_WALKERS) return;
    const pick = this.npcs.actors
      .filter((a) => a.life && this._free(a) && !a.life.path && a.life.until <= this.t)
      .sort((p, q) => p.life.until - q.life.until)[0];
    if (pick) this._assign(pick);
  }

  walkers() { let n = 0; for (const a of this.npcs.actors) if (a.life?.path && !a.special) n++; return n; }

  // ------------------------------------------------------------ choices
  _assign(a, { only = null, delay = 0, force = false } = {}) {
    const list = ACTS.filter(([k]) => !only || only.includes(k));
    // Weighted order without replacement.
    const order = [];
    const pool = list.slice();
    while (pool.length) {
      let r = Math.random() * pool.reduce((s, [, wgt]) => s + wgt, 0);
      const i = pool.findIndex(([, wgt]) => (r -= wgt) <= 0);
      order.push(pool.splice(i < 0 ? 0 : i, 1)[0][0]);
    }
    for (const act of order) if (this[`_try_${act}`](a, delay, force)) return true;
    return false;
  }

  _try_sit(a, delay) {
    const seat = this.seatFor(a.npc.id);
    if (!seat || !this._open(seat.x, seat.z, [a], { seat: true })) return false;
    this._go(a, { ...seat, mode: 'sit', approach: { x: seat.x, z: seat.z + 0.12 } }, 'sit', delay);
    return true;
  }

  _try_stand(a, delay) {
    const p = this.plan().get(a.npc.id);
    if (!p?.desk || !this._open(p.stand.x, p.stand.z, [a])) return false;
    this._go(a, { x: p.stand.x, z: p.stand.z, yaw: Math.PI, mode: 'stand' }, 'stand', delay);
    return true;
  }

  _try_pair(a, delay, force) { return this._gather(a, 2, delay, force); }
  _try_group(a, delay, force) { return this._gather(a, 3, delay, force); }

  /** Meet one or two classmates at a free chat spot in an aisle or at the back. */
  _gather(a, size, delay, force) {
    const w = this.world;
    const mates = this.npcs.actors
      .filter((o) => o !== a && o.life && this._free(o) && !o.life.path && (force ? !o.life.dest : o.life.until <= this.t + 8) && !o.life.visitedBy)
      .map((o) => ({ o, s: w.link(a.npc.id, o.npc.id) + Math.random() * 1.5 }))
      .sort((p, q) => q.s - p.s)
      .slice(0, size - 1)
      .map((x) => x.o);
    if (mates.length < size - 1) return false;
    const members = [a, ...mates];
    const centres = (this.game.scene.groups || []).filter((c) => c.zone === 'room').sort(() => Math.random() - 0.5);
    for (const c of centres) {
      const pts = members.map((_, i) => {
        const ang = (i / members.length) * Math.PI * 2 + 0.6;
        return { x: c.x + Math.cos(ang) * c.r, z: c.z + Math.sin(ang) * c.r };
      });
      if (!pts.every((p) => this._open(p.x, p.z, members))) continue;
      const until = this.t + rand(18, 40);
      members.forEach((m, i) => {
        const p = pts[i];
        this._go(m, { x: p.x, z: p.z, yaw: yawToward(p.x, p.z, c.x, c.z), mode: 'chat', center: { x: c.x, z: c.z } }, size === 2 ? 'pair' : 'group', delay + i * 0.35, until);
      });
      return true;
    }
    return false;
  }

  /** Stand beside a seated friend's desk and chat. */
  _try_visit(a, delay) {
    const friends = this.npcs.actors.filter((o) => o !== a && o.life && !o.special && o.mode === 'sit' && !o.life.path && !o.life.visitedBy && this._free(o))
      .sort((p, q) => this.world.link(a.npc.id, q.npc.id) - this.world.link(a.npc.id, p.npc.id));
    for (const f of friends.slice(0, 3)) {
      const p = this.plan().get(f.npc.id);
      if (!p?.desk || !this._open(p.stand.x, p.stand.z, [a, f])) continue;
      const seat = deskSeat(p.desk);
      const until = this.t + rand(15, 30);
      f.life.until = Math.max(f.life.until, until);
      f.life.visitedBy = a;
      this._go(a, { x: p.stand.x, z: p.stand.z, yaw: yawToward(p.stand.x, p.stand.z, seat.x, seat.z), mode: 'chat', center: { x: seat.x, z: seat.z }, visiting: f }, 'visit', delay, until);
      return true;
    }
    return false;
  }

  /** Go and talk to the teacher (at most two at a time, to the side so she stays reachable). */
  _try_teacher(a, delay) {
    const t = this.npcs.actors.find((o) => o.special === 'teacher');
    if (!t || this.phase !== 'life') return false;
    const tp = this.game.scene.teacherSpot;
    for (const v of TEACHER_VISIT) {
      if (!this._open(v.x, v.z, [a])) continue;
      this._go(a, { x: v.x, z: v.z, yaw: yawToward(v.x, v.z, tp.x, tp.z), mode: 'chat', center: { x: tp.x, z: tp.z } }, 'teacher', delay, this.t + rand(12, 24));
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ movement
  _go(a, dest, act, delay = 0, until = null) {
    const L = a.life || (a.life = {});
    const oldCenter = a.mode === 'chat' && !L.path ? a.center : null;
    const visitor = L.visitedBy;
    L.visitedBy = null;
    if (L.visiting?.life) L.visiting.life.visitedBy = null;
    L.visiting = dest.visiting || null;
    L.act = act;
    L.dest = dest;
    L.delay = delay;
    L.until = until ?? this.t + rand(15, 40);
    L.path = this._route(a, dest);
    a.center = null;
    a.mode = 'stand';
    a.home = { x: dest.x, z: dest.z, yaw: dest.yaw };
    // Nobody is left talking to an empty space.
    if (oldCenter) this._dissolve(oldCenter);
    if (visitor && visitor.life?.visiting === a && visitor.life.act === 'visit') this._toDesk(visitor, 0.6);
  }

  /** A group with one member left breaks up: the last one goes back to their desk. */
  _dissolve(center) {
    const left = this.npcs.actors.filter((o) => o.mode === 'chat' && o.center && !o.life?.path
      && Math.hypot(o.center.x - center.x, o.center.z - center.z) < 0.05);
    if (left.length !== 1 || !this._free(left[0])) return;
    this._toDesk(left[0], rand(0.5, 1.5));
  }

  _toDesk(a, delay) {
    if (!this._try_sit(a, delay)) this._try_stand(a, delay);
  }

  _route(a, dest) {
    const p = a.char.root.position;
    const goal = dest.approach || dest;
    return classroomRoute(p.x, p.z, goal.x, goal.z);
  }

  _arrive(a) {
    const L = a.life;
    const d = L.dest;
    if (!d) return;
    const c = a.char;
    c.speed = 0;
    a.home = { x: d.x, z: d.z, yaw: d.yaw };
    if (d.mode === 'sit') {
      c.setPosition(d.x, d.z);
      c.setYaw(Math.PI);
      c.setBase('sit', { height: 0.44 });
      a.mode = 'sit';
      a.center = null;
    } else if (d.mode === 'chat') {
      a.mode = 'chat';
      a.center = d.center;
      a.chatT = rand(0.3, 2);
      c.setBase('idle');
      c.faceToward(d.center.x, d.center.z, 6);
      if (L.visiting && L.visiting.mode === 'sit') L.visiting.char.play('happy', 1.0);
    } else {
      a.mode = 'stand';
      a.center = null;
      c.setBase('idle');
      c.turnTo(d.yaw);
    }
    a.savedMode = a.mode;
    if (L.act === 'intro') L.until = this.t + rand(4, 12);
  }

  // ------------------------------------------------------------ checks
  /** Someone the player or the story is using right now. */
  _held(a) { return a.engaged || a.waiting || a.hiddenForActivity || a.plan; }

  /** May the scheduler move this classmate? */
  _free(a) {
    if (a.special || this._held(a) || a.approached || a.intro || a.mode === 'ball' || a.mode === 'search') return false;
    if (this.npcs.approachQueue.some((q) => q.actor === a)) return false;
    const w = this.world;
    const fd = w.save.flags.fd;
    if ((fd === 'start' || fd === 'introduced') && (a.npc.id === w.save.firstFriend || a.npc.id === w.save.introNpc)) return false;
    return true;
  }

  _at(a, d) { const p = a.char.root.position; return Math.hypot(p.x - d.x, p.z - d.z) < 0.3; }

  /** Free to stand at (x, z): no furniture, not the player's seat, nobody there or heading there. */
  _open(x, z, ignore = [], { seat = false } = {}) {
    const scene = this.game.scene;
    if (!seat && !scene.collision.isFree(x, z, 0.26)) return false;
    if (nearPlayerDesk(x, z)) return false;
    const pl = this.game.player;
    if (Math.hypot(pl.x - x, pl.z - z) < 0.8) return false;
    for (const o of this.npcs.actors) {
      if (ignore.includes(o)) continue;
      const p = o.char.root.position;
      if (Math.hypot(p.x - x, p.z - z) < 0.62) return false;
      const d = o.life?.dest;
      if (d && o.life.path && Math.hypot(d.x - x, d.z - z) < 0.62) return false;
    }
    return true;
  }

  _teacherNods(dt) {
    this._nodT = (this._nodT ?? 3) - dt;
    if (this._nodT > 0) return;
    this._nodT = rand(2.5, 5);
    const t = this.npcs.actors.find((o) => o.special === 'teacher');
    if (!t || t.engaged || t.walk) return;
    const tp = t.char.root.position;
    const near = this.npcs.actors.find((o) => o.life?.act === 'teacher' && !o.life.path && o.mode === 'chat' && Math.hypot(o.char.root.position.x - tp.x, o.char.root.position.z - tp.z) < 1.6);
    if (!near) return;
    t.char.faceToward(near.char.root.position.x, near.char.root.position.z, 4);
    t.char.play(Math.random() < 0.5 ? 'nod' : 'talk', 1.2);
  }

  // ------------------------------------------------------------ tests
  snapshot() {
    const g = this.game;
    const w = this.world;
    const actors = this.npcs.actors.map((a) => {
      const p = a.char.root.position;
      return Object.freeze({
        id: a.npc.id, special: a.special, x: p.x, z: p.z, yaw: a.char.yaw, mode: a.mode,
        walking: !!a.walk || !!a.life?.path, activity: a.life?.act || null,
        deskIndex: a.special ? null : (this.plan().get(a.npc.id)?.desk ? this.plan().get(a.npc.id).index : null),
        stand: a.special ? null : Object.freeze({ ...(this.plan().get(a.npc.id)?.stand || {}) }),
      });
    });
    return Object.freeze({
      scene: g.sceneId, phase: this.phase, introPending: this.introPending, focus: INTRO_FOCUS,
      actors: Object.freeze(actors),
      player: Object.freeze({ x: g.player.x, z: g.player.z }),
      markerVisible: !!g.scene?.desk?.markerVisible,
      deskHighlighted: !!g.scene?.desk?.highlighted,
      deskFound: !!w.save.flags.deskFound,
      welcomed: !!w.save.flags.welcomed,
    });
  }
}
