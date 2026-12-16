# chess-training-app

A single-page web app that runs a daily chess training routine: drills, a record of every attempt, spaced reviews and progress. The routine is described in [doc/chess-training-routine.md](doc/chess-training-routine.md) and the app in [doc/chess-training-app-plan.md](doc/chess-training-app-plan.md).

The app holds logic and looks only. Positions, the routine's numbers and the training record live in a separate, private data repo.

## What is built

Stages 1 to 6 of the plan, which is all of release 1:

- the app shell: six destinations, a layout for phone, tablet and PC, and the board with the Merida pieces;
- the `training` command with `check`, `add`, `fix`, `import` and `rebuild`, for looking after the data repo;
- the format of the data repo's config files and position sets, with a made-up example in [sample-data/](sample-data);
- the data store: the connect screen, reading with a copy kept on the device, the queue of changes waiting to be pushed, and the Sets screen;
- the day-one drills, each writing to the record: Vision level 1 (Find square, Name square, Square colors), Knight routes, Mate in 1, Tactics for own-game positions, Calculation at mate in 2 with the line editor and the mate solver, and the five elementary mates against a tablebase built on the device, with fresh extra positions;
- review dates by the FSRS method, and reviews shown color-swapped or mirrored;
- the session: the day planned from the block limits, one limit per block, block clocks, pause and resuming on another device, the limits table in Settings, the recall and backlog guards, consolidation sessions with the mixed test and the cycle review, and the checkpoint under `state/`, rebuilt from the record when it is missing;
- the later levels: Vision levels 2 to 4 (Lines, Reach, Hidden knight routes) with checks of passed drills and the retirement of the Knight routes block; tactics themes with Learn, Mix and Maintain, probes, fading, and puzzle ratings by the Glicko-2 method; Calculation at mate in 3, and win-material blocks judged by the Stockfish engine, which runs in the browser;
- Progress: a card per line of the routine's “What to watch” table, among them training time per session and cycle, recall on reviews, positions mastered by collection, the Calculation split, the endings' grades, a board-shaped heat map per square drill, the review load of the coming days, and the guards;
- Repeat: a completed session run once more for trying the app, with the morning's positions and nothing recorded;
- Practice: a tile per drill and per level or ending already opened, for a time or a number of positions, drawing only on positions the routine has shown, and recording nothing;
- Misses: the misses of the position drills in one list, narrowed by drill and by days and put in any column's order, each opening its position in Practice;
- an installable app that works offline and updates itself at its next start.

## Setting up

The machine needs Python 3 and git, nothing else. Node.js is installed into a folder of this repo, never system-wide.

| Shell | Command |
| --- | --- |
| Windows cmd | `scripts\env.cmd` |
| bash | `. scripts/env.sh` |

The script creates the environment in `.venv/` on first use, installs the project's packages, and activates both in that terminal. Run it again after pulling; it updates only what changed. `deactivate` leaves the environment. Deleting `.venv/` and `node_modules/` removes every trace.

## Working on the app

In a terminal with the environment activated:

| Command | What it does |
| --- | --- |
| `npm run dev` | Serves the app locally and reloads it as files change. On the connect screen it also offers a made-up store, the files of `sample-data/` kept in the browser, so that the app can be tried without a token |
| `npm test` | Checks the types and runs the tests |
| `npm run build` | Builds the static site into `dist/` |

Every push to `master` is tested, built and published to GitHub Pages by [.github/workflows/publish.yml](.github/workflows/publish.yml).

## The `training` command

`training` looks after a clone of the data repo. Activating the environment puts it on the path; it works on the data repo it is run in, or on the one named with `--data <folder>`.

| Command | What it does |
| --- | --- |
| `training check` | Reports every problem in the config and the position sets, says when the checkpoint and the record disagree, and names the lines of `log/ratings.csv` that cannot be read. Changes nothing |
| `training add <set> <file.pgn>` | Checks the records of a PGN file and, if all pass, stamps their Ids and writes them into a set file |
| `training fix` | Tidies set files edited by hand: missing Ids, tag order, `SetUp "1"`, records in the wrong rating range. Notes a record that was deleted in `log/removed.csv`, so that its position leaves the schedule |
| `training import <set> --rating <low>-<high> --count <n>` | Takes puzzles from the Lichess puzzle database, by theme and rating, and adds them to a rated set: `tactics/<theme>`, `win-material` or `benchmark`. The database is downloaded once, about 310 MB, into `.cache/` |
| `training rebuild` | Replays the whole record under `log/` and rewrites the checkpoint under `state/` |

The game rating is entered on the Progress screen: **Add** or **Edit** beside it opens the list of entries, a date and a rating each, where one can be added, changed or removed. They are kept in `log/ratings.csv`, with a first line `date,rating` and then a line per entry such as `2026-12-07,1500`. The file can also be edited by hand; a third column named `note` is shown beside the figure, and the app leaves it as it is.

`training help` lists the options. To try it without a data repo:

```
training check --data sample-data
```

## Layout

| Folder | Holds |
| --- | --- |
| `src/core/` | The rules as plain TypeScript, with no screen or browser in them: set files, Ids, the mate solver, config, the record's files, the data store with its providers, the review schedule, the state worked out from the record, and what each drill asks and how it is graded. Used by both the app and the command, and covered by the tests |
| `src/app/` | The app's screens (React), and what only a browser has: its storage and the background reader of set files |
| `public/` | The installed app's icons. The engine's files are copied into `public/engine/` from the `stockfish` package when the app is served or built, and are not kept in git |
| `src/training/` | The `training` command |
| `sample-data/` | A small made-up data store, laid out like the real one, that the tests run against |
| `scripts/`, `bin/` | The environment scripts and the `training` launchers |

## License

GPL-3.0-or-later; see [LICENSE](LICENSE).

The app includes work by others:

| Part | Author | License |
| --- | --- | --- |
| [Chessground](https://github.com/lichess-org/chessground), the board | Lichess | GPL-3.0-or-later |
| [chessops](https://github.com/niklasf/chessops), the rules of chess | Niklas Fiekas | GPL-3.0-or-later |
| [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), the review schedule | Open Spaced Repetition | MIT |
| [Stockfish.js](https://github.com/nmrugg/stockfish.js), the Stockfish engine built for browsers | The Stockfish developers; built by Nathan Rugg | GPL-3.0 |
| Merida pieces (`src/app/assets/piece/merida/`), as shipped by Lichess, and the font of notation symbols made from them (`figurines.woff2`) | Armando Hernandez Marroquin | GPL-2.0-or-later |
