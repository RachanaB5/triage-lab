// An emergency room as a discrete event simulation. No dependencies, runs in Node and in the browser.
// Time is in minutes. Levels go from 1, the most urgent, to 5.

// Longest wait before treatment, and the share of patients who should make it.
// Source: Australasian Triage Scale, Australasian College for Emergency Medicine.
export const TARGET = [0, 0, 10, 30, 60, 120];
export const GOAL = [0, 1, .8, .75, .7, .7];

// Assumptions, not data from a hospital. Change them and run the experiment again.
export const DEFAULTS = {
  perHour: 12, doctors: 5,
  mix: [.01, .10, .35, .42, .12], // share of patients at each level
  minutes: [45, 35, 25, 15, 10], // average treatment time at each level
  spread: .6, // sigma of the log normal treatment time
  // How busy each hour is compared with the average, from midnight: quiet nights, busy evenings.
  day: [.55, .45, .4, .35, .35, .4, .55, .75, 1, 1.25, 1.4, 1.4, 1.35, 1.25, 1.2, 1.2, 1.25, 1.3, 1.4, 1.4, 1.3, 1.1, .85, .7],
};

export function random(seed) { // mulberry32: small, fast and the same everywhere
  let a = seed >>> 0;
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// Everyone who will walk in, decided before any policy runs. Every policy then faces
// exactly the same people, so the difference between two policies is not luck.
export function patients(opt, days, seed) {
  const o = { ...DEFAULTS, ...opt }, r = random(seed), out = [], peak = Math.max(...o.day);
  const mean = o.day.reduce((a, b) => a + b) / o.day.length, top = o.perHour * peak / mean / 60;
  const exp = () => -Math.log(1 - r()), normal = () => Math.sqrt(2 * exp()) * Math.cos(2 * Math.PI * r());
  const total = o.mix.reduce((a, b) => a + b);
  for (let t = exp() / top; t < days * 1440; t += exp() / top) {
    if (r() * peak > o.day[Math.floor(t / 60) % 24]) continue; // thinning, for a rate that changes by the hour
    let u = r() * total, level = 1;
    while (level < 5 && (u -= o.mix[level - 1]) > 0) level++;
    const avg = o.minutes[level - 1];
    out.push({ id: out.length, at: t, level, need: o.exponential ? exp() * avg : avg * Math.exp(o.spread * normal() - o.spread ** 2 / 2), start: -1, end: -1 });
  }
  return out;
}

// How many doctors are on duty each hour when shifts of 8 hours begin at these hours.
export const roster = starts => Array.from({ length: 24 }, (_, h) => starts.filter(s => (h - s + 24) % 24 < 8).length);

const first = (list, better) => { let b = 0; for (let i = 1; i < list.length; i++) if (better(list[i], list[b])) b = i; return b; };
const byLevel = (a, b) => a.level < b.level || a.level === b.level && a.at < b.at;
const none = -1;

// A policy looks at the waiting room and picks an index, or -1 to keep this doctor free.
export const POLICIES = {
  fifo: { name: 'First come, first served', pick: w => first(w, (a, b) => a.at < b.at) },
  strict: { name: 'Most urgent first', pick: w => first(w, byLevel) },
  clock: {
    name: 'Urgency plus waiting time',
    // How much of their safe wait has each person used up? The highest goes next.
    pick: (w, now) => {
      const used = p => p.level === 1 ? Infinity : (now - p.at) / TARGET[p.level];
      return first(w, (a, b) => { const x = used(a), y = used(b); return x > y || x === y && byLevel(a, b); });
    },
  },
  guarded: {
    name: 'Urgent first, then waiting time',
    // Levels 1 and 2 always go first. Only the rest compete on how long they have waited.
    pick: (w, now) => {
      const used = p => p.level <= 2 ? 1e9 - p.level : (now - p.at) / TARGET[p.level];
      return first(w, (a, b) => { const x = used(a), y = used(b); return x > y || x === y && byLevel(a, b); });
    },
  },
  fast: {
    name: 'One doctor kept for minor cases',
    pick: (w, now, doctor, doctors) => {
      if (doctor !== doctors - 1 || doctors < 2) return first(w, byLevel);
      const minor = w.filter(p => p.level >= 4);
      return minor.length ? w.indexOf(minor[first(minor, byLevel)]) : none;
    },
  },
};

// Step through time one event at a time: somebody arrives, a doctor finishes, or a shift begins.
// `doctors` is a number, or a list with how many are on duty in each hour of the day.
export class Room {
  constructor(people, doctors, policy) {
    this.people = people.map(p => ({ ...p })); this.duty = Array.isArray(doctors) ? doctors : null; this.policy = policy;
    this.doctors = Array(this.duty ? Math.max(...doctors) : doctors).fill(null);
    this.waiting = []; this.next = 0; this.now = 0;
  }
  onDuty(t) { return this.duty ? this.duty[Math.floor(t / 60) % 24] : this.doctors.length; }
  peek() {
    let t = this.next < this.people.length ? this.people[this.next].at : Infinity;
    for (const p of this.doctors) if (p && p.end < t) t = p.end;
    if (this.duty && this.waiting.length) t = Math.min(t, (Math.floor(this.now / 60) + 1) * 60);
    return t;
  }
  step() {
    const t = this.peek(); if (t === Infinity) return false;
    this.now = t;
    for (let i = 0; i < this.doctors.length; i++) if (this.doctors[i]?.end <= t) this.doctors[i] = null;
    while (this.next < this.people.length && this.people[this.next].at <= t) this.waiting.push(this.people[this.next++]);
    // A doctor whose shift is over finishes the patient in front of them, then goes home.
    let free = this.onDuty(t) - this.doctors.filter(Boolean).length;
    for (let i = 0; i < this.doctors.length && this.waiting.length && free > 0; i++) {
      if (this.doctors[i]) continue;
      const k = this.policy.pick(this.waiting, t, i, this.doctors.length);
      if (k < 0) continue;
      const [p] = this.waiting.splice(k, 1); free--;
      p.start = t; p.end = t + p.need; p.doctor = i; this.doctors[i] = p;
    }
    return true;
  }
  until(t) { while (this.peek() <= t) this.step(); this.now = t; return this; }
  finish() { while (this.step()); return this; }
}

const at = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0;

// What the waits looked like, leaving out the first hours while the room fills up.
export function measure(people, skip = 0) {
  const seen = people.filter(p => p.at >= skip && p.start >= 0), out = [];
  for (let level = 0; level <= 5; level++) { // 0 is everybody
    const w = seen.filter(p => !level || p.level === level).map(p => p.start - p.at).sort((a, b) => a - b);
    out.push({
      level, n: w.length, mean: w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0, median: at(w, .5), p95: at(w, .95), longest: w.at(-1) ?? 0,
      onTime: level && w.length ? w.filter(x => x <= TARGET[level] + 1e-9).length / w.length : null,
    });
  }
  return out;
}

export function run(opt, policy, days, seed, skip = 1440) {
  const o = { ...DEFAULTS, ...opt };
  return measure(new Room(patients(o, days, seed), o.doctors, POLICIES[policy]).finish().people, skip);
}
