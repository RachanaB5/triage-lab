// Compares ways of choosing the next patient, then looks for better shift times.
// Shifts are chosen on one set of months and judged on another. Writes results.json.
import { writeFileSync } from 'node:fs';
import { patients, measure, roster, Room, POLICIES, DEFAULTS, GOAL, random } from './src/sim.js';

const DAYS = 31, RUNS = 40; // each run is its own month, with the first day left out
const TEST = Array.from({ length: RUNS }, (_, i) => patients({}, DAYS, 1000 + i)), TRAIN = Array.from({ length: 10 }, (_, i) => patients({}, DAYS, 1 + i));
const trial = (months, doctors, policy) => months.map(p => measure(new Room(p, doctors, POLICIES[policy]).finish().people, 1440));
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const ci = a => 2.02 * Math.sqrt(a.reduce((s, x) => s + (x - mean(a)) ** 2, 0) / (a.length - 1) / a.length); // 95%, 39 degrees of freedom

function summary(name, months, doctors, policy) {
  const all = trial(months, doctors, policy), levels = [1, 2, 3, 4, 5].map(l => {
    const pick = k => all.map(r => r[l][k]);
    return { level: l, goal: GOAL[l], onTime: mean(pick('onTime')), onTimeCi: ci(pick('onTime')), median: mean(pick('median')), p95: mean(pick('p95')), longest: mean(pick('longest')) };
  });
  console.log(`\n${name}`);
  console.table(levels.map(l => ({ level: l.level, 'on time %': +(l.onTime * 100).toFixed(1), '±': +(l.onTimeCi * 100).toFixed(1), 'goal %': l.goal * 100, 'median min': +l.median.toFixed(0), '95th min': +l.p95.toFixed(0), 'longest min': +l.longest.toFixed(0) })));
  return { name, policy, levels };
}

// How far the levels fall short of their goals. Level 1 is left out, see the readme.
const short = r => [2, 3, 4, 5].reduce((s, l) => s + Math.max(0, GOAL[l] + .02 - mean(r.map(x => x[l].onTime))) * 10 - mean(r.map(x => x[l].onTime)) / 10, 0);

const START = [0, 0, 0, 0, 0, 8, 8, 8, 8, 8, 16, 16, 16, 16, 16]; // 15 shifts, 5 doctors round the clock
function search(policy, tries, seed) {
  const r = random(seed); let best = START, score = short(trial(TRAIN, roster(best), policy));
  for (let i = 0; i < tries; i++) {
    const next = [...best], n = r() < .5 ? 1 : 2;
    for (let k = 0; k < n; k++) { const j = Math.floor(r() * 15); next[j] = r() < .7 ? (next[j] + (r() < .5 ? 1 : 23)) % 24 : Math.floor(r() * 24); }
    if (Math.min(...roster(next)) < 2) continue; // never fewer than two doctors
    const s = short(trial(TRAIN, roster(next), policy));
    if (s < score) { score = s; best = next; }
  }
  return best.sort((a, b) => a - b);
}

const out = { settings: { ...DEFAULTS, runs: RUNS, days: DAYS - 1 }, rules: {}, rosters: {} };
for (const [id, p] of Object.entries(POLICIES)) out.rules[id] = summary(p.name, TEST, DEFAULTS.doctors, id);
for (const id of ['strict', 'guarded']) {
  const starts = search(id, 400, 7);
  out.rosters[id] = { ...summary(`${POLICIES[id].name}, same 15 shifts at better times`, TEST, roster(starts), id), starts, onDuty: roster(starts) };
  console.log('shifts begin at', starts.join(', '), '\non duty each hour', roster(starts).join(' '));
}
writeFileSync(new URL('results.json', import.meta.url), JSON.stringify(out, (k, v) => typeof v === 'number' ? +v.toFixed(4) : v, 1) + '\n');
