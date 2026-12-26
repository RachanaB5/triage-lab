# Triage Lab

An emergency room simulator that asks two questions: who should the doctor see next, and when should the doctors work?

My first hospital project, a [triage queue](https://github.com/RachanaB5/hospital_queue_system), always took the most urgent patient. I wanted to know what that does to everybody else, so I built this.

No dependencies. The engine is one file, [`src/sim.js`](src/sim.js), and runs in Node and in the browser.

## What I found

40 simulated months of 12 patients an hour and 5 doctors. Every rule faces exactly the same patients. The numbers are the share of patients seen within their safe wait.

| Rule | Level 2, 10 min | Level 3, 30 min | Level 4, 1 hour | Level 5, 2 hours |
|---|---|---|---|---|
| *Goal* | *80%* | *75%* | *70%* | *70%* |
| First come, first served | 31% | 47% | 67% | 90% |
| Most urgent first | 93% | 93% | 55% | 42% |
| Urgency plus waiting time | 47% | 54% | 55% | 58% |
| Urgent first, then waiting time | 93% | 53% | 54% | 57% |
| One doctor kept for minor cases | 84% | 73% | 61% | 43% |
| **Most urgent first, better shift times** | 96% | 98% | 93% | 88% |
| **Urgent first, then waiting time, better shift times** | 96% | 93% | 94% | 96% |

* **Most urgent first leaves people behind.** One in twenty of the least urgent waited over 13 hours.
* **The obvious fix hurts others.** If waiting time counts for everyone, very urgent patients seen on time fall from 93% to 47%.
* **Better hours beat better rules.** Moving the same 15 shifts of 8 hours to match the crowd did more than any rule for the queue, and all four levels met their goals.

The shift times were searched for on 10 months and judged on 40 other months.

## Why the engine can be trusted

With simple settings the right answer is known from queueing theory. The tests check the simulator against it:

* First come first served, against Erlang C
* Most urgent first, against Cobham's formula, at every level
* Urgency plus waiting time, against Kleinrock's delay dependent priority

Other tests make sure that nobody is lost or treated twice, that no doctor rests while someone waits, and that nobody starts a patient after their shift.

## Run it

You need Node 22 or newer.

```bash
npm test
npm run experiment                     # about a minute, writes results.json
python3 -m http.server -d demo 8000    # the page with the two waiting rooms
```

`demo/sim.js` is a copy of `src/sim.js`, so that the page can be hosted on its own.

## Limits

* The arrivals, the mix of patients and the treatment times are assumptions, not data from a hospital. They are all in `DEFAULTS`. The gain from moving shifts depends on how busy the evenings are.
* A level 1 patient waits for the next doctor to finish. A real team would drop everything. So level 1 is left out of the goals.
* There are no nurses, beds, tests or people who give up and leave.
* The safe waits follow the Australasian Triage Scale. Not for medical decisions.
