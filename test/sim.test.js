// The simulator is checked against queueing theory, where the right answer is known exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { patients, Room, POLICIES, TARGET, measure, run, roster } from '../src/sim.js';

const FLAT = { day: Array(24).fill(1), exponential: true };
const near = (got, want, within, what) => assert.ok(Math.abs(got - want) <= want * within, `${what}: simulated ${got.toFixed(2)}, theory ${want.toFixed(2)}`);

// Chance of having to wait with c doctors and a offered load (Erlang C).
function erlangC(c, a) {
  let term = 1, sum = 1;
  for (let k = 1; k < c; k++) sum += term *= a / k;
  const top = term * a / c * c / (c - a);
  return top / (sum + top);
}

function average(opt, policy, days, seeds) {
  const all = seeds.map(s => run(opt, policy, days, s));
  return all[0].map((_, i) => all.reduce((sum, r) => sum + r[i].mean, 0) / all.length);
}
const SEEDS = [1, 2, 3, 4, 5, 6];

test('first come first served matches Erlang C', () => {
  const opt = { ...FLAT, perHour: 12, doctors: 5, minutes: Array(5).fill(20) }, a = 4;
  near(average(opt, 'fifo', 900, SEEDS)[0], erlangC(5, a) * 20 / (5 - a), .04, 'average wait');
});

test('most urgent first matches the Cobham formula at every level', () => {
  const mix = [.1, .2, .3, .25, .15], opt = { ...FLAT, perHour: 12, doctors: 5, minutes: Array(5).fill(20), mix }, a = 4;
  const got = average(opt, 'strict', 900, SEEDS), w0 = erlangC(5, a) * 20 / 5;
  let used = 0;
  mix.forEach((share, i) => { const before = 1 - used; used += share * a / 5; near(got[i + 1], w0 / before / (1 - used), .06, `level ${i + 1}`); });
});

test('urgency plus waiting time matches Kleinrock’s delay dependent priority', () => {
  // One doctor, levels 2 to 5, priority growing at 1 / target for each minute waited.
  const mix = [0, .2, .3, .3, .2], opt = { ...FLAT, perHour: 2.4, doctors: 1, minutes: Array(5).fill(20), mix };
  const rho = .8, level = [5, 4, 3, 2], b = level.map(l => 1 / TARGET[l]), r = level.map(l => mix[l - 1] * rho), w = [];
  const base = rho * 20 / (1 - rho);
  level.forEach((_, p) => {
    let top = base, bottom = 1;
    for (let i = 0; i < p; i++) top -= r[i] * w[i] * (1 - b[i] / b[p]);
    for (let i = p + 1; i < 4; i++) bottom -= r[i] * (1 - b[p] / b[i]);
    w[p] = top / bottom;
  });
  const got = average(opt, 'clock', 6000, SEEDS);
  level.forEach((l, i) => near(got[l], w[i], .07, `level ${l}`));
});

test('nobody is lost, nobody is seen twice, no doctor sees two people at once', () => {
  const people = patients({}, 20, 9);
  for (const [name, policy] of Object.entries(POLICIES)) {
    const done = new Room(people, 5, policy).finish().people;
    assert.equal(done.length, people.length);
    for (const p of done) assert.ok(p.start >= p.at && p.end > p.start, name);
    for (let d = 0; d < 5; d++) {
      const list = done.filter(p => p.doctor === d).sort((a, b) => a.start - b.start);
      for (let i = 1; i < list.length; i++) assert.ok(list[i].start >= list[i - 1].end - 1e-9, `${name}: doctor ${d} overlaps`);
    }
  }
});

test('no doctor rests while someone they may treat is waiting', () => {
  for (const name of ['fifo', 'strict', 'clock', 'guarded']) {
    const room = new Room(patients({}, 10, 4), 5, POLICIES[name]);
    while (room.step()) assert.ok(!room.waiting.length || room.doctors.every(Boolean), name);
  }
});

test('an emergency is always next', () => {
  for (const name of ['strict', 'clock', 'guarded']) {
    const room = new Room(patients({ mix: [.1, .2, .3, .3, .1], perHour: 14 }, 30, 5), 5, POLICIES[name]);
    while (room.step()) { /* run */ }
    for (const p of room.people.filter(p => p.level === 1)) {
      const jumped = room.people.filter(q => q.level > 1 && q.start > p.at + 1e-9 && q.start < p.start - 1e-9);
      assert.equal(jumped.length, 0, name);
    }
  }
});

test('the same seed gives the same day', () => {
  assert.deepEqual(patients({}, 5, 42), patients({}, 5, 42));
  assert.notDeepEqual(patients({}, 5, 42)[0], patients({}, 5, 43)[0]);
});

test('the arrivals and levels come out as asked', () => {
  const p = patients({ perHour: 12 }, 1000, 3);
  near(p.length / 24000, 12, .01, 'patients an hour');
  near(p.filter(x => x.level === 3).length / p.length, .35, .02, 'share at level 3');
  near(p.filter(x => x.level === 4).reduce((s, x) => s + x.need, 0) / p.filter(x => x.level === 4).length, 15, .02, 'minutes at level 4');
});

test('measure counts who was on time', () => {
  const m = measure([{ level: 2, at: 0, start: 10 }, { level: 2, at: 0, start: 11 }]);
  assert.equal(m[2].onTime, .5); assert.equal(m[2].longest, 11);
});

test('a roster changes when doctors work, not how many hours', () => {
  const flat = roster([0, 0, 8, 8, 16, 16]), late = roster([2, 9, 9, 13, 17, 20]), sum = a => a.reduce((x, y) => x + y);
  assert.deepEqual(flat, Array(24).fill(2)); assert.equal(sum(late), sum(flat));
  const people = patients({ perHour: 5 }, 30, 8), a = new Room(people, 2, POLICIES.strict).finish().people, b = new Room(people, flat, POLICIES.strict).finish().people;
  assert.deepEqual(a, b);
});

test('nobody starts a patient after their shift', () => {
  const duty = roster([0, 7, 9, 9, 13, 15, 16, 16, 20]), room = new Room(patients({ perHour: 7 }, 30, 2), duty, POLICIES.guarded).finish();
  for (const p of room.people) {
    const busy = room.people.filter(q => q !== p && q.start <= p.start && q.end > p.start + 1e-9 && (q.start < p.start || q.id < p.id)).length;
    assert.ok(busy < duty[Math.floor(p.start / 60) % 24], `patient ${p.id}`);
  }
});
