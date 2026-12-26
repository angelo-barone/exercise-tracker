# Gym logbook

A gym logbook that runs on your phone like an app and works with no signal. It logs each set and suggests the weight for next time. I use it for my own workouts.

**[Try it](https://angelo-barone.github.io/exercise-tracker/)** in a phone browser. Nothing to install, and what you log stays on your phone unless you turn on sync.

<img src="docs/screenshot.jpg" width="560" alt="Two phone screens: logging sets for Lat Pulldown, and the history of recent workouts">

*Sample data, not real workouts.*

## What it does

- **Log a set** in a few taps: weight, reps and how hard it felt, plus drop sets.
- **Get the next weight.** When every set reaches the top of the rep range, it suggests more weight. Otherwise it says to hold or push for more reps.
- **Keep going offline.** Every set is saved on the phone straight away.
- **Look back** at every past workout, with the last weight and reps shown on each exercise.
- **Pick your machine.** If the usual one is taken, choose another from a list. Each machine keeps its own weights and notes.
- **See one muscle at a time.** Each day is a short list of muscles. Tap one to open its exercises.
- **Train upper, lower or full body** on days that share the same exercises and history as push, pull and legs.
- **Track the basics:** body weight as a weekly average, and a daily protein count.
- **Back up and restore** with one file, and get a reminder after 14 days.

## How it's built

One HTML file of plain JavaScript, with no framework and no build step.

| Part | What it does |
|---|---|
| [`index.html`](index.html) | The whole app |
| [`sw.js`](sw.js) | Keeps a copy of the app on the phone so it opens offline |
| [`program.json`](program.json) | The workout program. The app shows what a new version would change before you apply it |
| [`worker/`](worker) | Optional sync: a small private server on Cloudflare that keeps a copy of the data |
| [`tests/`](tests) | Automated checks, most of them run in a real browser |

More detail is in the [development notes](docs/DEVELOPMENT.md) and the [program file format](docs/PROGRAM_FILE.md).

## Run it on your computer

```bash
python3 -m http.server
```

Then open http://localhost:8000.

## Tests

There are 379 automated checks. They cover logging, backups, offline use, program updates, a full phone storage and the sync server. They use made up data only.

You need Node.js and [Playwright](https://playwright.dev).

```bash
export SITE=. NODE_PATH=$(npm root -g)
for t in hosted program groups body muscle finish worker version8; do node tests/$t.test.js; done
```

| File | Checks | Covers |
|---|---|---|
| `hosted` | 72 | Install, backups, offline use, editing, sync |
| `groups` | 65 | Several machines for one exercise |
| `program` | 56 | Program updates and broken files |
| `worker` | 48 | The sync server alone |
| `muscle` | 39 | Muscle headings |
| `body` | 34 | Body weight and protein |
| `finish` | 18 | Finishing a workout |

## How it was made

I decide what it does and test it on my own workouts. The code is written with Claude Code.

## License

MIT. See [`LICENSE`](LICENSE).
