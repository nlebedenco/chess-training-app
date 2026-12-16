# Chess training app: plan

Dec 6, 2026 · plan for the app that runs [the training routine](chess-training-routine.md)

A single-page web app, published on GitHub Pages from the public repo `nlebedenco/chess-training-app`, that runs the daily session block by block, records every attempt, schedules reviews, and shows progress. All data (positions, routine parameters, records) lives in the private repo `nlebedenco/chess-training-data`; the app contains logic and looks only.

## 1. Decisions taken

These come from your answers and are the basis of everything below.

| Topic | Decision |
| --- | --- |
| Data store | Private GitHub repo, reached with a personal access token entered in the app (section 2) |
| Build order | Day-one core first, then the levels the routine opens later, in the order their gates can open (section 12). You never train on a version in which a gate can open onto a level that is not built |
| Positions | All position data is yours and is added by you with the `training` command: mates in 1, 2 and 3 and the elementary endings from your own PGN files, puzzles imported from the Lichess puzzle database, own-game positions typed by you. Development and testing never depend on your files: they use a few made-up sample positions kept in the app repo |
| Position file format | PGN, one record per position |
| Routine parameters | In the data store, in a commented config file; the app holds no numbers of the routine |
| Block limits | Vision runs on time alone, with a time limit for each of its drills. Every other block has one limit: a time, or a number of positions, never both. Which it is and its value are set in the app's Settings and saved to the data store |
| Hint | A position that is not found has a way on: Hint, in Mate in 1, Tactics, Calculation and Endings. It is a miss like any other, but in Calculation, where the position is then found on the board. Knight routes has none: a route is tapped to its end |
| Offline | Installable app that works offline for every block. The elementary mates are answered from tables built on the device; only an ending too large for that uses the Lichess tablebase service |
| Calculation | Lines are entered in the app on a locked board; the app grades Calculated, Found or Missed |
| Name square | Answered with file keys a–h and rank keys 1–8 (keyboard on a PC) |
| Practice | Uses only positions the routine has already shown; nothing is saved |
| Ending extras | 3 random positions a day with near-maximum par, checked against the tablebase: those failed earlier that are due again, then fresh ones |
| Pushing | After every completed step: each Vision run, the Knight routes block, and each position in the other blocks |
| Commit author | The app's commits carry the app's own name and an address that belongs to no GitHub account, so they are not attributed to you |
| File formats | PGN for positions, CSV with a header row for records, YAML for config and summaries. No JSON and no XML anywhere in the data store |
| Sequence, not weekdays | Sessions are numbered in order; a day without a session is a rest day and changes nothing. There are no calendar weeks: the unit above the session is the cycle of five standard sessions and one consolidation session |
| Same day only | A session can be interrupted and resumed on the day it started, on the same or another device. On a later day it cannot be resumed; that day starts a new session from the first block |
| Framework | React, TypeScript, Vite |
| Tooling | Node.js is never installed system-wide. The project uses a Python virtual environment with nodeenv; dev tools may be written in Python |
| Project boundary | Everything is built inside the app repo and the data repo. No code, tools or files are taken from other folders or projects on your machines; the `training` command is written here, in TypeScript |
| License and board | Switch the app to GPL-3.0-or-later and use Lichess's Chessground board |
| Devices | iPhone or iPad (Safari, installed to the home screen) and Windows PC |

## 2. Data store

### Alternatives considered

| Option | Readable files and clean diffs | You add positions by commit | Sync across devices | What it costs | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Private GitHub repo + token** | Yes | Yes, natively | Yes | Nothing to run; token kept on each device | **Chosen** |
| GitHub Gist | Yes | Awkward: flat, no folders | Yes | Same token handling | Worse version of the above |
| Hosted database (Firebase, Supabase) | No: rows in a console | No | Yes, well | A project to keep alive; free tiers pause or change | Fails your two main requirements |
| Cloud drive files (Google Drive, Dropbox, OneDrive) | Readable, but no real diffs | By hand in a drive folder | Yes | App registration, sign-in flow, expiring tokens | More moving parts, less history |
| Device only, with export and import | Yes, when exported | No | No | Nothing | No shared record |
| Own small backend | Whatever we build | Whatever we build | Yes | A server to run and secure | Overkill for one user |

I agree with your suggestion. The private repo is the only option that gives readable files, real history, your own commit-and-push workflow for new positions, and no server to run. Its weak points are manageable: the token sits in the browser (section 9), and two devices can write at once (handled below).

### How the app talks to GitHub

Checked from this machine: `api.github.com` and the Lichess tablebase both accept requests from a browser page on another site.

- **Reading.** GitHub lists a folder's files with a fingerprint of each one's content, and a fingerprint for each sub-folder. The app compares these with what it already holds on the device, looks only into folders whose fingerprint changed, and downloads only files that changed. A normal start-up downloads nothing or one or two files, however many years of records exist.
- **Writing.** One sync is one commit that may touch several files, made in three requests. The final request only succeeds if nobody else pushed in the meantime; if it fails, the app pulls, merges and tries again.
- **Limits.** 5,000 requests an hour with a token; a training day uses a few dozen.

### The record is the truth; a checkpoint makes it cheap

The data store holds two things about your training:

- **The record** (`log/`): what happened, one line per attempt, only ever appended, until it is reset.
- **The checkpoint** (`state/`): where everything stands as of the last finished session. Next review date and scheduler state per position, current levels and gates, the session count, and one line of headline figures per session for the long-range charts.

The checkpoint can always be worked out again from the record, so the record is the truth. But the app does not work it out again in normal use:

- **Every start.** The device keeps the current state in its own storage and applies only the lines that are new. The cost does not grow with the years.
- **A new device.** It reads the checkpoint and the record lines written after it, at most a day or two. It also fetches the last 30 days of record files, which the 30-day figures and the Vision heat maps need. That is about 70 small files, the same after ten years as after one month.
- **Older record files** are fetched only if you open them, or for a rebuild.
- **Rebuild.** `training rebuild` on the PC replays the whole record and rewrites the checkpoint. It is needed only after you correct an old line by hand, or if the checkpoint is ever in doubt. The app offers the same on the Routine page, and only when the store has a record and no checkpoint, since no training can start then.
- **Kept honest.** Once a day `training check` (section 3) replays the record on GitHub and reports any difference from the checkpoint.

What this design buys:

- **Merging is simple.** Two devices that both wrote just have lines to append. If both also wrote a checkpoint, the later one is rebuilt from the earlier one plus the lines since.
- **You can correct the record.** Fix or delete a wrong line, push, rebuild, and every date and gate follows.
- **A session can move between devices.** Start on the PC, sync, continue on the iPad: today's used minutes come from today's lines.

## 3. Data repo layout and formats

```
chess-training-data/
  README.md                 how to add positions; format reference
  config/
    routine.yaml            every number of the routine; edited by hand only
    blocks.yaml             minutes and maximum positions per block; edited in the app or by hand
    profile.yaml            your starting puzzle rating, time target per cycle, device labels, commit author
    scheduler.yaml          the review scheduler's numbers: the method's published defaults at first, yours after `training tune`
  sets/                     position sets: you write, the app only reads
    mates-in-1/1-polgar.pgn                           one file per collection: a number for its place, then a name of yours
    mates-in-2/1-polgar.pgn
    mates-in-3/1-polgar.pgn                           used once Calculation reaches mate in 3
    own-games/2026.pgn                              one file per year
    endings/1-queen.pgn  2-rook.pgn  3-two-rooks.pgn  4-two-bishops.pgn  5-bishop-knight.pgn
    endings/pawn/1-king-pawn.pgn  2-queen-pawn.pgn  3-lucena.pgn  4-philidor.pgn
    tactics/fork/1000-1099.pgn  1100-1199.pgn ...   a folder per theme, a file per rating range
    win-material/1000-1099.pgn ...                  Calculation's win-material positions, a file per rating range
    benchmark/1100-1199.pgn ...                     a file per rating range
    openings/main-lines.pgn ...                     opening lines from the starting position, for Vision's Sequence level
  log/                      the record: the app appends, you may correct
    attempts/2026-12/07.csv one file per training day; one line per attempt on a position
    vision/2026-12/07.csv   one file per training day; one line per Vision or Knight-route answer
    sessions/2026-12.csv    one file per month; one line per block per sitting
    ratings.csv             game rating every 3 months, entered on the Progress screen or by hand
    reset.csv               one line each time the record was reset: when, and on which device
  state/                    the checkpoint: written by the app at the end of each session
    schedule/               next review date and scheduler state per position,
      mates-in-1/polgar.csv   one file per set file, so a session rewrites only the files it touched
    status.yaml             session count, current levels, gates, guards
    history.csv             one line per session: the headline figures behind the long-range charts
```

**Three formats, one job each.** PGN for positions, CSV for records, YAML for config and for the checkpoint's status file. Every CSV file starts with a row of column names. The data store holds no JSON and no XML.

### Position sets (PGN)

One record per position. A set is a folder under `sets/`, holding one or more PGN files (see "Files arranged by use" below). Tags, in the order they are written:

| Tag | Required | Meaning |
| --- | --- | --- |
| `Id` | Yes | A UUID version 7, unique across the whole store, and nothing else: any other value is an error. Written once, never changed or reused: the record refers to it |
| `SourceName` | No | The source material: a book's title, "My games" |
| `SourceRef` | No | Where the position is in that source: `#243`, `pg. 23 fig. 2`, a game and move number |
| `Rating` | Tactics, win material, benchmark | Puzzle rating: measured by the source (Lichess), or your estimate for a position that has none |
| `RatingDeviation` | No | How uncertain that rating is, on the Glicko-2 scale. Lichess supplies it; an estimate gets a wide one, so that a result on that position moves your own rating less |
| `Themes` | No | Space-separated motif names (the Lichess names used by the routine's waves) |
| `LastMove` | No | Opponent's last move as two squares (`e8d7`). Kept with the position; the board does not show it |
| Standard PGN tags | No | `Event`, `Date`, `White`, `Black` and the like, if you want them; the app shows them and otherwise ignores them. `SetUp "1"` belongs here and lets other chess programs open the file |
| `FEN` | Yes, except in `openings` | The position the solver sees, solver to move. Always the last tag. Written once, never changed. An opening line has none: it starts from the starting position |

So the order is: `Id`, the `Source` tags, the other tags of our own, then standard tags, then `FEN`. Other chess programs do not mind the order of tags when reading.

Move text is the solution from that position, in normal notation, ending with the game's result (`1-0`, `0-1`) or `*`. A comment in braces is shown after the answer. A variation in parentheses at one of the solver's moves is an equally correct alternative.

```
[Id "01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10"]
[SourceName "An example book of mates"]
[SourceRef "#243"]
[Themes "backRankMate"]
[SetUp "1"]
[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]

1. Rd8# *

[Id "01a24d7c-6d01-7a55-9d10-c4e2b7f81a36"]
[SourceName "An example book of mates"]
[SourceRef "pg. 23 fig. 2"]
[SetUp "1"]
[FEN "7k/8/5K2/8/8/8/8/6R1 w - - 0 1"]

1. Kf7 Kh7 2. Rh1# *

[Id "01a24d80-11c4-7b02-a7e9-5d3f0c9e6b48"]
[SourceName "My games"]
[SourceRef "1 Dec 2026, move 18"]
[LastMove "e8d7"]
[SetUp "1"]
[FEN "q5nr/1ppknQpp/3p4/1P2p3/4P3/B1PP1b2/B5PP/5K2 w - - 1 18"]

18. Be6+ Kd8 19. Qf8# { I played 18. Qxg7 and lost the thread. } *

[Id "01a24d7c-6d02-70cf-b3a4-e81d27c5f690"]
[SetUp "1"]
[FEN "8/8/8/3k4/8/8/8/KQ6 w - - 0 1"]

*
```

**Ids.**
- You never type one. You write a record without an `Id`, and `training add` stamps a fresh UUID version 7 on every record that lacks one as it files them. It also puts the tags in the order above and adds `SetUp "1"`. `fix` does the same for records you typed straight into a set file.
- An `Id` that is not a UUID version 7 (another version, or not a UUID at all) is never accepted. `check` fails on it, and the app does not use the record. `add` and `fix` replace it with a fresh version 7 Id and list every replacement they made. That is safe, because a record with such an Id was never usable, so no training history can refer to it.
- A valid `Id` is never replaced by any command.
- A UUID version 7 begins with the moment it was made, so Ids sort by the time their records were stamped.
- The price is readability: `01a24d7c-6d00-7d3a-…` in a record line says less than a short hand-made id would. The app's screens and its commit messages therefore name a position by its set file and its `SourceRef`, or failing that its place in the file, with the Id alongside.

**Write once.**
- `Id` and `FEN` are never edited. A corrected position is a new record with a new Id; the faulty record is deleted.
- A deleted record's attempts stay in the record, and the position leaves the schedule. The corrected one starts as unseen.
- The app learns that a record was deleted from `log/removed.csv`, which has one line for each deleted position: the day it was noted, its Id and the set file it was in. A position named there is on no schedule, whatever the record says of it, on every device and in every replay: a checkpoint that still has it drops it when it is read, and an attempt at it, from a device that still holds the old set file, counts as tried and schedules nothing. `training fix` writes the line when it finds that a record of the last push is gone, and `training check` fails on a record that is gone and not noted, and on a noted Id that a set still has. After a deletion `training rebuild` brings the checkpoint in step, as `check` says.
- Everything else may be corrected in place: the `Source` tags, `Rating`, `RatingDeviation`, `Themes`, the solution and its comments.
- `training check` enforces this on every push by comparing with the previous commit: an Id whose FEN changed is an error.

**Same position twice.** Two records with the same FEN and different Ids are two entries, in the same set or in different ones. Each is shown, graded and scheduled on its own, so a set may repeat a position on purpose. `training check` does not object; a listing of repeated positions is available on request.

**Sequence.**
- **There is no order tag.** A file's sequence is the order of its records in the file, from top to bottom. What you see when you open the file is what the drill does.
- **A set's sequence.** A set is a folder: its sequence is its files in the order their names give, each file in its own sequence. The order is in the names by one rule, not by how the names happen to sort: a file of a set that is not filed by rating begins with a number and a dash (`1-polgar.pgn`, `2-lichess.pgn`), and the files are taken by that number, the smallest first, 10 after 9. No two files of a folder have the same number, and `training check` fails on a file without one. A file of a rated set is named by its rating range. Every name under `sets/` is in lower case: letters, digits, and a dash between the words of a name. A theme's folder is the theme's name written that way, so the theme Lichess calls `discoveredAttack` is in `tactics/discovered-attack`; the config and the `Themes` tag keep the name as Lichess writes it. With one file per set, as your collections have now, that is just the file's sequence. In the rated sets (tactics, win material and benchmark) the rating range comes first: the drill chooses the range, and the sequence is that of the range's file.
- **Every drill follows it.** New positions are taken in the sequence of their set in every block, also where the routine would allow a random pick: Calculation, tactics within a rating range, the benchmark. A set that repeats positions on purpose, as Polgar's mates in 2 and 3 do, is therefore served as its author arranged it. Reviews are not affected: they come by due date. What stays random is what is generated instead of taken from a set (Vision squares, knight routes, the three extra ending positions) and what the Vision block draws for its later levels (opening lines for Sequence, shown positions for Flash), since Vision is not worked through like a book.
- **Adding at a place.** `training add` puts new records at the end of the file, or where you say:

  ```
  training add mates-in-1/1-polgar.pgn new.pgn                  at the end of that file
  training add mates-in-1/1-polgar.pgn three.pgn --after 500    after the 500th record of that file
  training add mates-in-1/1-polgar.pgn three.pgn --before 10    in front of the 10th
  ```

  The place is named by a record's number in the file, counted from 1 as the Sets screen shows it, or by its Id. The records of the input file keep the order they have in it.
- **By hand works just as well.** To insert, move or remove positions, cut and paste records in the file with an editor. Records you typed in then need `training fix` for their Ids, and it notes a record you removed, so that its position leaves the schedule. Either way the diff shows the records that were inserted or moved and nothing else, and no other file changes.
- **A record's number is only a count.** It shifts when something is inserted in front of it. That harms nothing: training history refers to Ids, never to a place in a file.
- **What is given up.** A chess program that sorts or regroups games when it saves a file would change the sequence, and no tag would be left to restore it from. The diff shows such a change before you commit, and git can undo it.
- **What the queue does with an insert.** New positions are always taken from the first position of the sequence not yet seen. Records inserted among positions you have already seen therefore come up next; records inserted further on come up when the queue reaches them; records added at the end join the end, as the routine says.
- A corrected record takes over the place of the one it replaces.

**Per drill.**
- **Mate in 1.** Any move that mates is accepted, as the routine defines it; the written move is there for you and for `training check`.
- **Mate in 2 (and 3).** Only the first move matters; the app works out every reply and every mate itself. A fuller line is allowed.
- **Tactics and own-game positions.** The whole main line; the app plays the opponent's moves.
- **Endings.** Position only. Par is not stored: it comes from the tablebase and is written into the log with each attempt. The standard `Result` tag states the task: `1-0` or `0-1` means you play the winning side, `1/2-1/2` means you defend a drawn position. Without it the position is taken as a win for the side to move. `check` asks the tablebase whether each new position really is what its `Result` says.
- **Win material.** The whole main line, like tactics; the `Rating` is required.
- **Openings.** Each record in `sets/openings/` is a line of moves from the starting position, at least 2 moves long, with no `FEN`. A longer line, or a whole game, is fine: the drill reads only as many moves from its start as it needs, 8 at most. The standard `Opening` and `ECO` tags, when present, give the line's name and code, which the drill shows after you answer. The records get Ids from `add` like any others, so that the record can name them.

**How positions get in: one input format, one command.** There is one way in, and it is the same for every source: a PGN file whose records are in the format described above, handed to the `add` command together with the set file it goes into, given as its path under `sets/`:

```
training add mates-in-2/1-polgar.pgn C:\Downloads\more-mates.pgn
training add tactics/fork C:\Downloads\forks.pgn
```

- **A set file that does not exist yet is created.** You choose its name.
- **For the rated sets (tactics, win material, benchmark) you name the folder,** and `add` puts each record into the file of its rating range, at the end. To put records at a chosen place in one range, name that file (`tactics/fork/1200-1299.pgn`) and use `--after` or `--before`; `add` then refuses a record whose `Rating` is outside the file's range.

The input file can be anywhere on the PC and is only read, never changed or deleted. `add` checks every record first and, if any fails, adds nothing and says why. Otherwise it stamps the Ids and writes the records into the set file in your clone of the data repo. Then you commit and push. The tools know nothing about where a file came from.

What a file needs for that:

| | Required of every record | Done by `add` |
| --- | --- | --- |
| Position | A `FEN` tag | |
| Solution | Move text from that position (not needed for endings) | |
| Identity | Nothing: an `Id` may be absent | Stamping a version 7 `Id` where there is none, and replacing any `Id` that is not version 7 |
| Sequence | Nothing: the records are taken in the order they have in the file | Placing them at the end of the set file or at the place you name |
| Rating | For tactics, a `Rating` in each record or one estimate for the whole file (`--rating`); for win material and the benchmark, a `Rating` in each record; for every other set, nothing | Writing the estimate and a wide `RatingDeviation` into records that have no `Rating` |
| Other tags | Only tags from the table above and standard PGN tags; `check` reports any other name, so a mistyped tag is not silently ignored | Tag order, `SetUp "1"` |
| File | Any name, any place, any number of records | Writing into the set file you name, or by rating range for the rated sets |

- **Converting is not the tools' job.** A collection that exists in some other shape, with other tag names for instance, is brought into this format before it is handed to `add`: by hand, with an editor's search and replace, or with a throwaway script that is not part of this project. PGN is plain text and such conversions are a few lines each, different every time, and run once.
- **Your Polgar mates and your endings** come in this way, added by you once the command exists. Each becomes one set file and keeps the sequence it has in your file, repeated positions included. Nothing in the project's development or tests reads them.
- **A position with no rating,** from a book for instance. Mates, endings and own-game positions never need one: nothing in their drills uses it. Only tactics and the benchmark choose by rating, so there a position must have a figure to be chosen at all. For tactics you give your estimate when adding: `training add tactics/fork book.pgn --rating 1300`. Records that already have a `Rating` keep it; the others get the estimate and a `RatingDeviation` of 350 (a config value; Lichess puzzles are typically under 100). The deviation is what the rating method uses to weigh a result, so a right or wrong answer on an estimated position moves your puzzle rating about half as much as one on a measured puzzle, with no special rule in the app. You can correct an estimate later by editing the tag. The benchmark takes measured ratings only, because its score is compared from one time to the next; `add` refuses `--rating` there.
- **One converter is part of the project: Lichess.** It is not a one-off: every new batch of tactics, win-material or benchmark puzzles goes through it, and its source is a table, not PGN. It has two sources, the puzzle database and the list of named openings (below). `import` reads the Lichess puzzle database, takes a given number of puzzles that match the themes and rating range you give, turns each into a record in the input format, and adds them to the set exactly as `add` would:

  ```
  training import tactics/fork --theme fork --rating 1000-1400 --count 400
  training import win-material --theme short --any-theme advantage,crushing --not-theme mate --rating 1000-1400 --count 200
  training import benchmark --rating 1100-1300 --count 300
  ```

  Each record gets the position after the opponent's move as `FEN`, that move as `LastMove`, the solution in normal notation, `Rating`, all its `Themes`, `SourceName` "Lichess puzzle database" and the puzzle's id as `SourceRef`. It skips puzzles already present in that theme, and can require a minimum popularity so that poor puzzles stay out. The benchmark is kept apart: a puzzle that is in the benchmark set is never imported anywhere else, and the other way round, so benchmark puzzles really are unseen. With an option it writes the batch to a file instead, for you to look over and `add` yourself.
- **Where the Lichess puzzles come from.** Lichess offers no service that hands out puzzles in bulk by theme and rating range. What it publishes is its whole puzzle collection as one file, free to use, renewed every month: about 310 MB compressed, about six million puzzles, one line each with the position, the solution, the rating, its deviation, a popularity score and the themes. So the first time you run `import`, the command itself downloads that file, into a cache folder inside the app repo that git ignores. Later runs read the copy on disk; `--refresh` fetches the current one. Nothing of it is committed anywhere except the puzzles you import. The app never touches this file: it only reads the set files in the data repo.
- **Opening lines from Lichess.** Lichess also publishes its list of named openings, in the public domain: 3,865 lines when I read it, each with an ECO code, a name and the moves from the starting position, in five small text files. `training import openings/lichess.pgn --source openings` downloads them into the same cache folder and adds one record per line: the moves, the name in `Opening`, the code in `ECO`, and `SourceName` "Lichess chess-openings". Lines already present are skipped, so the command can be run again when Lichess extends the list. 507 of the lines reach 8 complete moves, the length the Sequence drill's last step needs; shorter steps have more to draw from.
- **Own-game positions** are typed, a few at a time.
- **Polgar's positions stay in the private data repo.** The public app repo carries only a few made-up positions as test material.

**How the app finds a position.** PGN is the format the positions are stored and exchanged in, not what the app works from while you train.
- **Read once.** When a set file is new or changed, the app downloads it and reads it through once, in the background. Each record goes into the device's database, which lives on the device's disk, keyed by Id and also findable by set file, place in the sequence, rating and theme. The PGN text is then dropped.
- **Lookup.** Finding a position is a keyed lookup in that database, not a walk through a file. It takes about the same time with 500 positions as with 500,000.
- **Memory.** Only the positions of the block in progress are in memory, a few dozen at most. More positions in the store mean more disk used on the device, about 35 to 70 MB per 100,000 positions, not more memory.
- **Changes.** GitHub's file listing says which files changed, so only those are read again, and only after you changed them: a fraction of a second for most files, a few seconds for the largest. All of them are read again once when the config's rules for sets change, or when a new version of the app reads set files differently (`SET_READING` in `src/core/store/dataStore.ts`): what an earlier version found wrong does not stay on a device.

**Files arranged by use.** A file is the unit that has an order of its own, so there is one file per thing that is worked through from start to end, and the names of folders and files tell the app which file it needs without opening any. No index file exists: GitHub's listing of names, which the app fetches anyway, is the index.

| Set | How the drill picks new positions | Files | What the app fetches for a block |
| --- | --- | --- | --- |
| Mate in 1 | In the set's sequence | One file per collection, a number for its place and a name of yours: `1-polgar.pgn` | The set's files, if new or changed |
| Mate in 2, Mate in 3 | In the set's sequence; while you are below the band, the next one in sequence whose first move is a check | One file per collection | The set's files, if new or changed |
| Tactics | By theme and by rating near a target; within a rating range, in that file's sequence | A folder per theme, in it one file per range of 100 rating points: `tactics/fork/1200-1299.pgn` | The files of the active themes at the wanted ranges |
| Benchmark | Within the fixed rating range, in each file's sequence | One file per range of 100 rating points | The files of the chosen ranges |
| Endings | Each ending's positions in its file's sequence | One small file per ending | The current ending's file |
| Own games | All of them, in sequence | One file per year | The year files |

- **Sizes.** Your largest collection, Polgar's mates in 2, is one file of about 1.1 MB with 3,412 records. A device downloads and reads it once, in a few seconds, and again only after you change it. Nothing forces a split, and nothing forbids one: a set may hold several files, taken in name order.
- **An insert touches one file.** Adding or inserting mates in 1 changes the mates-in-1 file you named and no other; the same holds for each ending and for each rating range of a theme.

- **Reviews.** A position due for review was shown before, so the device that showed it already has its file. A device that has not seen it learns from the checkpoint which file holds it, since the checkpoint is kept per set file, and fetches that file.
- **At the start of a session** the app fetches whichever of the files today's blocks need are new or changed, on most days none, so the session can then run without a connection.
- **The rest, quietly.** Once a session's needs are met, the app fetches the remaining set files in the background, a few at a time, so that the Sets screen can give exact totals and browsing works offline. This can be switched off in Settings; training never waits for it.
- **You name the file; in rated sets `add` does the filing.** For mates, endings and own games the records go into the file you name. For tactics, win material and benchmark `add` puts each record into the file of its rating range and creates files as needed. `check` fails on a file in a rated set whose name is not a rating range, and on anything under `sets/` that is not a PGN file.
- **In rated sets, the `Rating` decides and the path follows.** If you correct a `Rating` so that it leaves its file's range, `fix` moves the record to the end of the file where it now belongs. `check` fails when a record sits in a range its `Rating` does not put it in.
- **A puzzle with several themes.** The `Themes` tag lists all of them, in any order. The folder the record is in says which one this entry counts for, and `check` only requires that folder's theme to be among those listed. The same position can be entered under any or all of its themes: one record per folder, each with its own Id and every other tag the same. They are separate entries, shown, graded and scheduled on their own.
- **The width of a rating range** (100 points) is a value in the config.

### The record (CSV)

The attempt and Vision records are one file per training day, in a folder per month. The app pushes after every completed step (section 4), and each push has to send the whole of every file it changes; a day's file is a few kilobytes where a month's would be a hundred or more.

`log/attempts/2026-12/07.csv`

```
time,day,block,kind,item,result,grade,ms,moves,par,note,device
2026-12-07T18:21:40Z,2026-12-07,mates1,new,01a24d7c-6d00-7d3a-b1f0-3a9c5e8d2f10,right,good,6400,,,,iPad
2026-12-07T18:22:05Z,2026-12-07,mates1,review,01a24d7c-6d00-7e91-8c22-71b04fa6d3e5,wrong,again,9100,,,Qh5,iPad
2026-12-07T18:35:10Z,2026-12-07,mates1,retry,01a24d7c-6d00-7e91-8c22-71b04fa6d3e5,right,,4200,,,,iPad
2026-12-07T19:02:44Z,2026-12-07,calc,new,01a24d7c-6d01-7a55-9d10-c4e2b7f81a36,found,,212000,,,Kf7; 1 reply unanswered,iPad
2026-12-07T19:31:09Z,2026-12-07,endings,new,01a24d7c-6d02-70cf-b3a4-e81d27c5f690,good,good,48000,10,9,,iPad
```

- `item` is the position's Id. The longer Ids add about a third to each line; the size projections in section 4 change by less than their own uncertainty.

- `day` is the session's date on the device; `time` is the exact moment in UTC.
- `kind`: new, review, retry (ungraded), extra (fresh ending position, identified by its FEN), test (mixed test), and later probe and benchmark.
- `result`: right, wrong, or unknown when you pressed "I don't know"; Calculation and Endings use their own outcomes. Unknown and wrong are both misses and both grade as Again, but stay distinguishable.
- `note` keeps what you actually played when it was wrong, so misses can be studied.

`log/vision/2026-12/07.csv` has one line per answer (`time,day,drill,side,run,gate,asked,answer,ok,ms,device`); `gate` marks the first run of a drill each day, the one that counts toward its gate. In the later levels `asked` names the item and the question: a line, a piece list, an opening's Id with the number of moves, or a position's Id. About 300 lines a day, kept apart from the position attempts so those stay readable.

`log/sessions/2026-12.csv` has one line per block per sitting (`day,session,type,length,block,planned_s,planned_items,active_s,started,ended,items,ended_by,device,app`); `ended_by` is time, count, empty, skipped, pause, moved (continued on another device) or midnight. The planned limits are written with each line, so changing a limit later does not rewrite history: `planned_s` or `planned_items`, whichever the block has, the other empty. `length` held the day length that earlier versions offered; a day has none any more, so the column stays and is written empty. A line is written when its sitting starts, with `ended` empty, and completed when the sitting ends: this is how another device sees that a session is open elsewhere. It is the only kind of line the app ever amends, and only the device that wrote it does so.

### Routine parameters (YAML)

`config/routine.yaml` holds every number in the routine document, with comments. The app checks it on load and, if something is missing or wrong, stops with a message naming the line; it has no fallback values of its own. An excerpt:

```yaml
version: 1

session:
  counts_after_minutes: 30
  consolidation_every: 6
  calculation_max_minutes: 45         # with minutes freed by Mate in 1 and Tactics, where those blocks and Calculation are limited by time

mates1:
  set: sets/mates-in-1
  target_seconds: 10
  new_per_day: { normal: 15, raised: 30, raise_at: 0.90, drop_below: 0.85 }

vision:
  squares:
    gate: { correct: 0.96, days: 3 }
    answer_cap_seconds: 5              # for the average, an answer counts as this long at most
    # The average time of an answer. The first step passes the drill; each later one is asked for at a check.
    find:   { average_seconds: [1.5, 1.3, 1.15, 1.0] }
    name:   { average_seconds: [1.5, 1.3, 1.15, 1.0] }   # keyed answer: raise if two taps prove slower than speech
    colors: { average_seconds: [2.0, 1.7, 1.5, 1.3] }

scheduler:
  method: fsrs
  target_recall: 0.90
  longest_gap_days: 365
  mastered: { due_in_days: 30, last_right: 3 }

endings:
  order: [queen, rook, two-rooks, two-bishops, bishop-knight]
  good:   { par_plus: 2, par_times: 1.25 }
  slower: { par_times: 2, max_moves: 50 }
  easy_seconds_per_move: 3
  pass_share: 0.80
  extras: { count: 3, min_share_of_longest_par: 0.8 }
```

`config/blocks.yaml` holds the block list of each session type. It is the one config file the app writes: the Settings screen edits it and commits the change, so both devices share it. You can still edit it by hand. A block has one limit, its minutes or its positions, and an entry with both or with neither is an error. The app sets no break, so the list has none. Vision has an entry for each of its drills, all seven in every list and one after the other. Its minutes are the length of one run, and a drill done from White's and from Black's side takes them twice. The block is as long as the day's runs together, so a side that has passed makes it shorter.

```yaml
version: 1

standard:
  - { block: vision,  drill: find,          minutes: 2 }
  - { block: vision,  drill: name,          minutes: 2 }
  - { block: vision,  drill: colors,        minutes: 2 }
  - { block: vision,  drill: diagonals,     minutes: 2 }
  - { block: vision,  drill: ranks,         minutes: 2 }
  - { block: vision,  drill: reach,         minutes: 10 }
  - { block: vision,  drill: hidden-knight, minutes: 15 }
  - { block: knight,  minutes: 5 }
  - { block: mates1,  minutes: 15 }
  - { block: tactics, minutes: 25 }
  - { block: calc,    minutes: 30 }
  - { block: endings, positions: 10 }

consolidation:
  - { block: vision,  drill: find,          minutes: 2 }
  - { block: vision,  drill: name,          minutes: 2 }
  - { block: vision,  drill: colors,        minutes: 2 }
  - { block: vision,  drill: diagonals,     minutes: 2 }
  - { block: vision,  drill: ranks,         minutes: 2 }
  - { block: vision,  drill: reach,         minutes: 10 }
  - { block: vision,  drill: hidden-knight, minutes: 15 }
  - { block: knight,  minutes: 5 }
  - { block: mates1,  minutes: 10, reviews_only: true }
  - { block: tactics, minutes: 15, reviews_only: true }
  - { block: mixed,   positions: 20 }
  - { block: calc,    minutes: 30 }
  - { block: endings, positions: 8, reviews_only: true }
```

### The `training` command

`training` is a small command-line program for looking after the data repo: it checks it, adds positions to it, and rebuilds the checkpoint. You run it as `training check`, `training add mates-in-2/1-polgar.pgn C:\Downloads\more-mates.pgn`, and so on. It is part of this project, lives in the app repo, and is built from the same code the app uses to read files and apply the rules of chess, so the two cannot disagree about what is valid. It exists because you enter positions by hand: without it, a mistyped position would first show up as a broken drill in the middle of a session.

It has seven commands:

| Command | What it does | Changes files? |
| --- | --- | --- |
| `check` | Reports every problem it finds, with file and record | No |
| `add` | Takes a set file (for a rated set, the set folder or one of its files) and the path of a PGN file in the input format; optionally `--after` or `--before` a position of that set file, and `--rating` for tactics positions that have no rating. Checks the records; if all pass, stamps their Ids and writes them into the set file, in the order they have. The given file is only read | Set files only |
| `fix` | Tidies set files after you edited them by hand: stamps a version 7 Id where one is missing or not version 7, puts tags in the agreed order, adds `SetUp "1"`, and moves a record whose `Rating` left its file's range. Never touches a valid Id, any FEN, or the order of a file's records | Set files only |
| `rebuild` | Replays the whole record and rewrites the checkpoint | `state/` only |
| `import` | Takes puzzles from the Lichess puzzle database by theme, rating range and number, or with `--source openings` the lines of Lichess's list of named openings; turns them into records in the input format, and adds them to a set as `add` would. Downloads its source on first use into a cache folder in the app repo | Set files only |
| `tune` | Fits the review scheduler's numbers to your own record, so that your recall on reviews lands near the routine's 90%, then rebuilds the checkpoint. Run by the daily Action when due, or by you | `config/scheduler.yaml` and `state/` |
| `upgrade` | Rewrites the record, checkpoint and config after the data format changed | Everything but `sets/` |

What `check` verifies:

- **Set files:** the PGN can be read; every record has an Id, each is a UUID version 7, and none is used twice; no Id's FEN differs from the previous commit; tags are in the agreed order and none has an unknown name; theme names are known; in tactics, win material and benchmark every record has a `Rating` and sits in the file of its range.
- **Chess:** positions are legal; solutions are legal moves; a "mate in 1" really mates; the first move of a mate in 2 or 3 really forces mate against every reply, and other first moves that also work are reported; a new ending position is what its `Result` says, by the tablebase; an opening line is legal from the starting position.
- **Config:** every value the app needs is present and of the right kind.
- **Record and checkpoint:** record files are well formed, and the checkpoint matches what replaying the record gives.

Where it runs:

- **On your PC,** in a clone of the data repo, with the app repo's environment activated in that terminal, before you push: `add` for new positions, `fix` after hand edits, `check` at any time.
- **On GitHub, when you push positions or config.** A GitHub Action in the data repo checks out the app repo at a pinned version, sets up its environment, and runs `check` on every push that changes `sets/` or `config/`. The commit gets a pass or fail mark, and GitHub emails you on a failure.
- **Not on the app's pushes.** The app pushes up to 90 times a session. Checking each would use more than the 2,000 minutes of Actions a month that GitHub's free plan gives private repos, so pushes that only touch `log/` or `state/` do not start it.
- **Once a day,** on a timer, for the record and checkpoint check. The same run tunes the review schedule when that is due (section 7) and commits the result under its own name. This is the only thing the Action ever writes; if its push is refused because something else was pushed meanwhile, it drops the result and tries again the next night.
- **In the app.** The Sets screen runs the same checks on what it downloaded and shows the errors. Notes are shown by the command only.

## 4. Sync

- **Device first.** Every answer is written to the device's own storage the moment it is given, then queued for the data store. Nothing is lost if the connection drops or the tab closes.
- **The device's storage is kept.** A browser may delete a site's storage when the device runs short of space, and the answers still waiting to be pushed are nowhere else. Each time it opens the data store, the app asks the browser to keep its storage until you clear it yourself. Each browser decides by its own rules, most without asking you (Firefox asks), and an installed app is the surest to be granted.
- **When it pushes.** After every completed step: each Vision run (Find, Name and Colors from each side), the Knight routes block, and each position in Mate in 1, Tactics, Calculation, Endings and the mixed test. Also at the start and end of each block, on pause, when the app goes to the background, and on a "Sync now" button.
- **Never in the way.** Pushes run in the background and the next position appears at once. If you answer faster than a push completes, the next push carries everything since. If GitHub is unreachable or asks the app to slow down, answers wait on the device and go with the next push.
- **What a push contains.** The day's attempt or Vision file and, at block boundaries, the month's session file. The checkpoint in `state/` is written once per session, at its end, or at the next start if the session was closed by midnight.
- **Whose commits.** The token is yours, so by default GitHub would record every commit under your name and email. The app instead names the author itself, which GitHub allows for commits made this way: a name such as `Chess Training (iPad)`, so that the app's commits and your own are told apart at a glance and with `git log --author`. The email with that name belongs to no GitHub account, so the commits show only the app's name: no avatar, no link to your profile, nothing added to your contribution graph. The address ends in `.invalid`, an ending reserved so that it can never be a real mailbox (for example `app@chess-training.invalid`); name and address are set in `config/profile.yaml`. The push itself is still yours: only your token can write to the repo.
- **Commit messages** say what happened, such as `2026-12-07 #14 Mate in 1: no. 243 miss` or `2026-12-07 #14 Vision: Find, White side, 61 answers`.
- **When it pulls.** On start, on resuming, when a push is refused because the other device pushed first, and on request from the Sets screen after you push new positions.
- **Status.** A small indicator in the header: synced, n waiting, offline, or needs a new token. Beside it, on every page, a red "errors" when the config or the sets have any; a tap on it opens their list on the Sets page.
- **Two devices.** Meant to be used one at a time. If both wrote, lines from both are kept; nothing is overwritten.

### Merging, file by file

The app never asks git to merge. When a push is refused it fetches the current files and applies its own changes on top of them, by a fixed rule per kind of file. A conflict in git's sense, two versions that cannot be combined, exists for only one file.

| File | Who writes | Rule when two devices both changed it | Can it conflict? |
| --- | --- | --- | --- |
| Day records (`log/attempts`, `log/vision`) | The app, by adding lines | Keep every line from both, in time order. A line is identified by its time to the millisecond, its device and its item, so nothing is added twice | No |
| Session file (`log/sessions`) | The app; each device amends only its own lines | Keep every line from both; a device's newer version of its own line replaces its older one | No |
| Checkpoint (`state/`) | The app; the Action after a tuning | Not merged: worked out again from the earlier checkpoint and the lines since. When `config/scheduler.yaml` has changed, a device first takes the checkpoint from the repo, then applies its own newer lines | No |
| Block limits (`config/blocks.yaml`) | The app's Settings, or you by hand | Settings changed on only one side are kept. The same setting changed on both: the later change wins and the app tells you | Yes, resolved as stated |
| Game ratings (`log/ratings.csv`) | The app's Progress screen, or you by hand | Line by line: entries added on either side are kept, and an entry removed or changed on one side is removed or changed | No |
| Sets, `routine.yaml`, `profile.yaml` | Only you | The app never writes them | No |
| `config/scheduler.yaml` | The Action when it tunes, or you with `training tune` | The app never writes it | No |

- **A reset of the record.** It needs a connection. One commit deletes `log/attempts`, `log/vision`, `log/sessions` and `state/`, and adds a line to `log/reset.csv`; sets, config, game ratings and `log/removed.csv` stay. A device that finds a line there it has not seen drops its copy of the record and any answers it had not sent, so that nothing of the old record comes back. A session open there stops at once and says why, and nothing more of it is written. It learns of the reset when it starts, or with the next thing it sends: an answer, or a block started or resumed. The old record stays in the repo's git history.
- **Device labels must differ.** The rules rely on each device having its own label; at setup the app refuses a label already present in the record.
- **Clocks.** Lines from two devices are ordered by each device's own clock. A difference of a second or two can only change which of two overlapping answers counts as the first.
- **Your own pushes.** Your clone falls behind while you train, so `git pull` comes first. The app's commits touch `log/` and `state/`, yours touch `sets/` and `config/`, so git combines them without asking. Git can stop on a conflict only if you edit a file the app also writes: today's record file while a session is running, `config/blocks.yaml`, or `state/` after a rebuild on a clone that was not up to date. Pull before a rebuild, and correct past days, not the current one.

### What per-step pushing costs

Projected for a full two-hour session at the block maximums, six sessions a cycle, about 310 sessions a year.

| | Per session | Per year |
| --- | --- | --- |
| Commits | About 55 at the start, up to about 90 once Tactics is full | 17,000 to 28,000 |
| Records as plain files (what a clone checks out) | About 30 KB | About 9 MB |
| Repo history as GitHub stores it once compacted | About 80 KB | About 25 to 30 MB |
| The same before GitHub's periodic compaction | About 250 KB | Up to about 80 MB |
| Data sent by the device | Under 1 MB | |
| Write requests to GitHub | About 270, at most about 200 in one hour | |

- **Size.** GitHub recommends keeping a repo under 1 GB. At 30 MB a year that is decades away.
- **GitHub's limits.** 5,000 requests an hour, and for requests that create content 80 a minute and 500 an hour. The busiest hour of a session uses about 200, counting all three requests of every push.
- **History.** This is the real cost: `git log` for the data repo becomes a per-position diary, about 80 lines a training day. Your own commits that add positions are easy to pick out with `git log -- sets` or by author, since the app's commits carry a different committer name.
- **Your local clone** falls behind by a day's commits each session, so `git pull` comes before your own push. That was already true with fewer commits.

The figures are estimates from line lengths and git's storage format, not measurements; the first weeks of real use will show the true numbers.

### How long the repo lasts

Assuming a session every day and new positions arriving as fast as the routine can use them (at most about 55 a day: 30 mates in 1, 20 tactics, a few for Calculation).

| What grows | Per year, as GitHub stores it once compacted |
| --- | --- |
| Records and their commit history | 25 to 35 MB |
| Position sets (about 20,000 positions a year at about 200 bytes) | 1 to 2 MB |
| The checkpoint in `state/` | 2 to 5 MB |
| **Total** | **About 30 to 40 MB** |

- **GitHub publishes no hard maximum for a repo.** It recommends staying under 1 GB and "strongly" recommends under 5 GB. At 40 MB a year the first line is about 25 years away and the second more than a century.
- **Positions hardly matter.** The records are bounded by the minutes you train, not by how many positions exist: a larger set does not make a day's record longer.
- **What the estimate depends on.** GitHub compacts repos on its own schedule, which it does not publish. Before compaction the same history takes two to three times the space. If GitHub compacted far less than expected, the 1 GB line would come in roughly 6 to 10 years instead of 25.
- **Why the review-date summary is split up.** As one file it would grow with every position ever seen and be stored again in full each session; before compaction that alone could reach hundreds of megabytes a year after a decade. One file per set file keeps each day's rewrite to the sets actually reviewed. The largest, for Polgar's mates in 2, reaches about 300 KB once every one of its positions has been seen; a session changes a few dozen of its lines, and compaction stores little more than those.
- **A readout instead of a guess.** GitHub reports each repo's size; the Sets screen shows it with the growth per year so far.
- **The way out, if ever needed.** The size is almost all history, not content: the files themselves grow by about 13 MB a year. Collapsing the history into a single commit keeps every record and returns the repo to that size; only the commit-by-commit diary is lost.

The first start on a new device does not grow with the years either: it fetches the config, the position sets, the checkpoint and the last 30 days of records (section 2). Only a rebuild reads the whole record, at two files per training day; the Misses screen fetches an older month of attempts when it is asked for one, and the device keeps it. After ten years that is about 6,000 files, more than the 5,000 requests GitHub allows in an hour, so a rebuild that old is better run with `training rebuild` on the PC from your local clone, where no requests are needed.

## 5. Screens and layout

Six destinations: **Routine** (the session), **Practice**, **Progress** (the dashboard), **Misses**, **Sets** (the data sets), **Settings**.

**Reading order.** A screen is read from the top left to the bottom right, so what is read comes first and the board after it: text to the left of the board on a wide screen, above it on a phone. Buttons sit on the left or at the bottom. **Next** is the exception: where a screen has one, it is at the top right, the last button of the line above the drill, so it is in the same place in every drill. In Practice it is left out where it would only end the run (the time is up, or the last position of the count has its answer): the back arrow, at the top left, leads to the same screen. The position viewer of Sets keeps its pair, Previous and Next, together. Every screen with a board follows this: the drills, Practice and the position viewer of Sets.

Phone, portrait: a short reading area on top (the block's line and what is asked), the board at full width under it, then the answer area and the buttons. While a drill runs, the tab bar gives way to the drill's own controls.

```
+--------------------------------+
| Mate in 1 12/30 07:42      II |  block, positions done of the maximum, time left, pause
| White to move                  |  what is asked; the verdict after the answer
+--------------------------------+
|                                |
|          board (square,        |
|          full width)           |
|                                |
+--------------------------------+
|                       [ Hint ] |  answer area
|                                |  (keys for Name square, line editor for Calculation)
+--------------------------------+
| Routine Practice Progress Misses | hidden while a drill runs
+--------------------------------+
```

The navigation shows only on the six screens it leads to: Routine, Practice, Progress, Misses, Sets and Settings. A screen opened from one of them (a Practice drill's own screen, Game rating, a set file being browsed) has a back arrow at the top left instead and no navigation under it.

Tablet in landscape and PC: a narrow navigation rail on the left, then the reading column, then the board on the right, as large as the window height allows. The reading column holds what is asked at the top, the answer area and buttons under it, and what the phone has to hide: the day's blocks with planned and used minutes, and the Calculation line editor at full size.

```
+----+--------------------------+-------------------------------+
| R  | Mate in 1  07:42         |                               |
| P  | White to move            |                               |
| Pr +--------------------------+                               |
| S  |                 [ Hint ] |        board                  |
|    |                          |        (as tall as the        |
|    +--------------------------+         window allows)        |
|    | Session 14               |                               |
|    | Vision        10/10  ok  |                               |
| St | > Mate in 1   7/15      |                               |
|    |   Tactics      0/25      |                               |
|    |   Calculation …          |                               |
+----+--------------------------+-------------------------------+
```

iPad in portrait uses the phone arrangement with the area under the board split in two columns, and a board narrow enough to leave the buttons under it in view.

### Connecting a device

There are no user accounts and no password: the app has no server that could check one. A device is connected to a data store instead, once, on a screen that asks for:

| Field | Value |
| --- | --- |
| Provider | GitHub; the only choice for now |
| Repository | Owner and name, such as `nlebedenco/chess-training-data` |
| Token | The personal access token for that repo |
| Device label | Filled in with a guess from what the browser reports; changeable. Used in the record and in commit authors |

The device label is guessed as the phone model, the tablet model, or the operating system followed by "PC":

| Device | What the browser reveals | Guess |
| --- | --- | --- |
| iPhone | That it is an iPhone, never which model | `iPhone` |
| iPad | That it is an iPad, never which model | `iPad` |
| Android phone or tablet | Often the model name | The model, such as `Pixel 9`; otherwise `Android phone` or `Android tablet` |
| Windows, macOS or Linux computer | The operating system | `Windows PC`, `Mac`, `Linux PC` |

If the guess is already used by another device in the record, a number is added (`iPhone 2`), since labels must differ.

- **No branch setting.** The app asks GitHub which branch is the repo's default and uses that one, at every start. For your data repo that is `master`. If the default branch is ever renamed or changed on GitHub, the app follows without anything to reconfigure.
- **Check on connect.** The app reads the repo with the token and confirms that the token may write to it and that the config files are there, before it saves anything. A wrong repo name, a token without write permission and an empty repo each get their own message.
- **Stays connected.** The details are kept in the browser's storage on that device, so the screen is seen once per device. It comes back only when GitHub rejects the token itself, for example after it expires (a token GitHub still accepts, used with a repository it is not for, is reported as a repository that cannot be found), and then asks for the token alone.
- **Disconnect** in Settings forgets the token and removes the device's copy of the data. Anything not yet pushed is pushed first, or you are warned.
- **Provider as a seam.** Everything the app needs from the data store is behind one small interface: list files with their fingerprints, fetch a file, and commit several files at once only if nothing changed in between. GitHub is its one implementation. Another provider can be added later if it offers the same three things to a browser page; nothing else in the app would change.

## 6. The session (Routine)

- **Start.** The screen shows what today is (standard or consolidation, session number, whether any guard is active) and the day's blocks with their limits, each with a check mark in the Status column once it is done. A day has no length to choose: a shorter or longer day is made by changing the block limits in Settings.
- **Where the day stands.** Right after the session's number a tag says one of three things, in lower case like the sync tag: "pending" (gray), "in progress" (amber) or "complete" (green). Text is added only for what the list below it does not show: that a completed session does not count, or that the session is open or paused on another device. The active time is on Progress.
- **Repeat.** Once the day's session is complete the screen offers Repeat, for trying the app: the session once more from its first block, with the positions it had this morning. Nothing of a repeat is recorded, on the device or in the data store, so it counts toward nothing: it runs on a training of its own that stands where the day began, which is the whole record without today's lines, replayed. Days from before those the device keeps are fetched once for it, which needs a connection. The screens of a repeat have **Skip** at the top right, which they alone have and which is all that tells them from the day's session: it passes over the drill on screen, a Vision run or a whole block, running or waiting. The back arrow, like any other way of leaving a repeat, drops it; Repeat always starts from the first block. What it cannot try is recording and syncing.
- **Vision by drill.** The day's list, here and beside the board during the session, does not show Vision as one line. It names each drill the Vision block holds today (on day one Find square, Name square and Square colors) with the minutes its runs take. The config keeps one total for the block, because the split is not fixed: a drill that has passed gives its runs to the ones still open, and a new level brings new drills.
- **Running.** Blocks follow in order. Vision is a fixed number of timed runs. Every other block ends at its one limit: its time, or its number of positions. The line above a drill shows how far the block is by that limit: the time left, counting down, or the number of the position on screen of all ("3/30"), counting up from 1, in Practice too. "Of all" is the number the day really has for the block, its limit or fewer: Mate in 1 takes 15 new positions a day, so with no review due it counts to 15 of a limit of 30. A block that waits for Start shows what it has: its time, or the positions done of all, "0/15" at first. The positions done are counted from the answers in the record, on every screen alike, and not from the count a session line has: a sitting left open on another device has none yet. A Vision run is cut off the moment its time is up: what is on screen then is dropped unanswered. In every other block time never cuts an item off: the item open when the time runs out is still solved or given up, and the block ends after it, before the next one. A block with nothing left ends early. The signals are beeps, each with a vibration, which a setting of the device turns off: one when a position is solved (Mate in 1, Tactics, Calculation, Endings), as it stands solved on the board: a position calculated in full has its beep once its line was played, two at the end of a Vision run and of every block, and three when the last block is done and the Routine page comes back. Where two fall together, only the longer one is heard. In Practice the first two are the same. A drill that ends by itself stays on screen as it stood: a Vision run whose time is up, and Knight routes, whose last route moved on without a tap. A set position that is solved, or whose solution was played, stays on screen until you tap its Next; the block's clock stands still while a solved one stays. **Next**, in amber at the top right, where a repeat has Skip while the drill runs, brings what follows, so the screen changes only on a tap. A block whose end follows a tap on its own Next goes on at once. The end is written when the drill ends, not when Next is tapped. Minutes that Mate in 1 and Tactics leave unused move to Calculation up to the configured cap, where those blocks and Calculation are limited by time; a block limited by its positions has no minutes to give or to take.
- **What counts as a position.** Each position shown for the first time in the block, whether a review or a new one. The ungraded retries of missed positions come after the maximum is reached and do not count toward it, but they do stop at the time limit.
- **Reviews keep their priority.** Reviews due come first, so the maximum is filled with reviews before any new position; today's limit for new positions still applies inside it.
- **Block limits in Settings.** A table of the blocks of each session type, each with the kind of its limit, Minutes or Positions, and its value. Vision has a row for each of its drills, the ones of later levels included, with the minutes of one run; a drill taken from both sides is marked "each side". A change is saved to `config/blocks.yaml` in the data store and applies from the next session.
- **Between two drills.** The next block, or the next Vision run, is on screen and waits for **Start**, off the clock. It is drawn as its drill will be: the line above it with what the block has left, an empty board, nothing yet where the drill says what is asked, and Start under everything else, so that nothing moves when it is tapped. No position is shown before the clock runs. Entering a session from the Routine page leads to that screen too. Nothing is said about the block that ended: the day's list and Progress have its figures.
- **The way out.** Every screen of a session has the back arrow at its top left. It leaves the session as it stands, which is a pause, and leads to the Routine page, where **Resume** stands in the place of Start. There is no Pause button and no button to stop for now: the arrow, or leaving the app, is the pause.
- **Session clock.** Counts only active time. It is kept in the record and shown on Progress, not on the session's screens: a drill shows one clock, its own. The clock pauses by itself when the app goes to the background or the screen locks; coming back shows Resume. Pausing in the middle of a timed item hides the position and voids that item; it returns to the queue.
- **No break and no stand-up prompt.** The clock runs only while a drill runs, so a rest is taken between any two drills, for as long as one likes: the app sets none and mentions none. The record of earlier versions has lines for a break; they are read past.
- **Same day only.** A session can be interrupted and resumed any number of times on the day it started. At midnight on the device's clock an unfinished session is closed as it stands and can never be reopened. The next training day, whether it is the next calendar day or a week later, starts a new session from the first block.
- **A sequence, not a calendar.** Sessions are numbered in order and the weekday plays no part. A day without a session is a rest day; training seven days running just moves through the sequence faster. Nothing is made up and nothing is penalized.
- **Counting.** A session takes its place in the sequence once it reaches 30 active minutes. One closed before that keeps its recorded attempts but does not advance the sequence, so the next day gets the same number and the same type.
- **Cycles instead of weeks.** Every 6th counted session is a consolidation session with its own block list, the mixed test and the review screen at the end. Five standard sessions and their consolidation session form a cycle, and the cycle is the unit for everything above a session: the time target of 11.5 hours (6 sessions of about 115 minutes), the change in positions mastered, the cycle review, the mixed test's rolling figure over 4 cycles, and one new tactics theme per cycle at most. Figures the routine states in days (recall over 30 days, median over 14 days, reviews due in the next 7 days) stay in days.

### Moving between devices

A session can be interrupted on one device and resumed on another the same day. This costs little, because today's progress is worked out from today's lines: once the second device has the first one's lines, it knows as much as the first.

- **What a pause is.** Three things pause a session: tapping Pause; the app leaving the foreground (home screen, another app, screen lock, another browser tab); and the app being closed or killed. On the device itself all three are the same: every answer was saved when it was given and the clock is saved every few seconds, so the session is found paused at that moment when the app is next opened.
- **What reaches the other device.** Only what was pushed. Tapping Pause pushes and shows when it is done, so it is the reliable way to hand over. Because the app pushes after every completed step, a session interrupted in any way has already sent everything up to the last finished step, provided the device was online. When the app leaves the foreground it tries one more push, but iOS may suspend it first. When the app is killed from the app switcher, iOS gives it no dependable moment to send anything; at worst the step just finished stays on that device until the app is opened there again.
- **How.** Pause on the first device; pausing pushes at once. Open the app on the second: it pulls, shows the tag "in progress" with "Paused in Mate in 1 on iPad at 18:40.", and offers Resume here.
- **What carries over.** The session number and type, the block you are in, minutes used and positions done in every block, the session clock, the misses still waiting for their ungraded retry, and minutes already freed for Calculation.
- **What does not.** Whatever was unfinished when you paused starts again: a position being solved returns to the queue, Calculation lines not yet committed are lost, an ending in play restarts with no grade, a Vision run restarts.
- **First device still open.** If the first device shows an open sitting with no pause (left running, or it lost its connection), the second says so and asks before taking over. When the first device next syncs it sees the later sitting, closes its own as moved, and stops.
- **First device never synced.** The second device cannot know what was done and offers the session as it last saw it. When the first device syncs later, the lines of both are kept; a position may then appear twice that day and a block may run over its limits. Nothing is lost or overwritten.
- **Needs a connection** on both devices at the moment of the hand-over.

One device holds the session at a time: the one whose sitting is the latest in the record.

- **Resuming is a claim.** Resume here first pushes a line that opens a sitting on this device, and drills start only when that push has gone through. GitHub accepts a push only if nothing else was pushed since the device last looked, so of two devices that tap Continue at the same moment exactly one succeeds. The other is refused, pulls, sees the sitting just opened elsewhere, and asks whether to take over.
- **Taking over.** If you say yes, the second device becomes the holder. The first learns it at its next push, which comes after its next finished step: it closes its sitting as moved and stops. At most one step is done on both.
- **Offline.** The holder may carry on without a connection. A device that is not the holder cannot claim the session offline; it has to wait for a connection.
- **Holder offline, other device takes over.** The second device cannot reach the first, so after asking you it takes over. The first carries on unaware until it reconnects, then stops as moved. Everything it did meanwhile is kept and merged.
- **The same position answered on both.** Both lines stay in the record. The earlier one counts; the later one is treated like an ungraded retry, so a position is never graded twice in one session. A block may end up over its limits for that day.
- **Screen stays on** during a session where the browser allows it.

## 7. The drills

Each drill is one component used by both the session and Practice; Practice simply switches recording off. The endings are the exception: in Practice they have a board of their own, on which a position can be explored (see Practice in section 8).

**Hint.** Mate in 1, Tactics, Calculation and Endings have **Hint**, at the right under the board, so that you never have to guess; no drill has an "I don't know" button. It has the same three steps in all of them: the first press marks the piece that moves with a green contour, the second shows the move as an arrow, and the third makes it, after which the other side replies. At the next position Hint starts over with the piece. The first hint makes the position a miss, but in Calculation, where the position is "Found on the board" once its solution was played. The move can also be made by hand at any time, and the solution is written out only once it was played. Knight routes has no Hint: a route is tapped to its end. Giving a position up is a miss like any other, as the routine treats a solution looked at: you tried the position and could not solve it, so nothing on screen tells it from a wrong answer, in the drill, in a Practice report or on Progress. Only the record keeps `unknown` as what was answered. What follows is the same as after a wrong move: the solution is shown, you play it once (a knight route is only shown, and an ending shows no solution: it is looked into in Practice), and in the pattern drills the position returns for its ungraded retry. The square drills of Vision have no such button: each answer is a second or two, and the run is timed.

**Vision, level 1.** One run for each drill and side, as long as the drill's minutes: five runs of 2 minutes with the starting figures.
- *Find square:* an empty board without coordinates, White or Black at the bottom; the square's name is shown large, and said aloud if "Use voice" is on in Settings; tap the square. A tap on the square asked shows green for a moment. A tap on another square is a miss: that square shows red for a few seconds, the message reads "That is b2, not f5", and the square asked has to be tapped before the next one comes. The correction is not recorded as a second answer.
- *Name square:* a square gets a green contour; answer with a file key then a rank key (or two keystrokes). The keys have the size of the keys of the iPhone's own keyboard, 32 by 42 on a screen 375 wide, and stand 12 apart in both directions; they keep that proportion to the screen's width. A wrong name is a miss: the square named gets a red contour for a few seconds, the message reads "That is b2, not f5" in red above the board, where the file typed so far stands (the words speak of the square with the red contour, as in Find square), and the right name has to be given before the next square comes. The correction is not recorded as a second answer.
- *Square colors:* no board; the name is shown in the place and size it has in the other two drills; tap Light or Dark. On a phone the two keys stand in the middle of the room under the name, and keep that place whatever is said under them. Start stands at the bottom of the screen as in the other two.
- The line above the run names the drill and the side at the bottom ("Find square: White") and shows the time the run has left, in Practice too. The runs of the later levels have the same line.
- A run that waits to be started is drawn as it will be, with every part in its place: the board, the keys, and the room where the square's name will stand, empty until Start. **Start** stands under everything else, as wide as the drill and on a phone at the bottom of the screen, so that nothing moves when it goes. When the time of a run is up the run stays on screen, with nothing where the square was named, no key marked, and **Next** at the top right; the tap on it brings the next run, waiting, and nothing but the side of the board changes.
- **Above the board.** The room above the board is the same in every drill, so the board has one place through the whole session. The Vision drills and Knight routes show there what is asked, a square or a route, centered and large. Mate in 1, Tactics, Calculation and Endings leave it empty: whose move it is ("White to move", "White mates in 2") stands in the line above the drill, after its count or its time: "1/30 · White to move". How the answer went ("Right · 4.2 s", "A miss", "Correct", "Good") stands under the board, in Mate in 1 and Tactics at the left of the row that has Hint at its right. That line stays on one line, cut short if it has to be. Neither the theme nor a second try is named, nor the ending or the number of its position.
- The board stays where it is from one square drill to the next. Find square and Name square have the same place above the board, of one height whatever stands in it: the square asked in the one, the file typed so far or the last wrong answer in the other. The name is a little smaller than other things asked, and the room kept free around the board is the same in every drill, so the board has one size and one place.
- No count of right and wrong answers is shown while a run is on; only the last wrong answer is, in words, and nothing else stands under the board. Nothing is reported when the run is over either: Progress has the figures.
- Squares come at random, never twice running. A run in the block draws evenly and counts toward its drill's gate, and a practice run brings weak and slow squares more often; each drill and side passes on its own. A side that has passed leaves the block from the next day, and the block is shorter by its run.

**Knight routes.** A white knight stands on the start square and the target square has a green ring; both are also named. Tap each square the knight jumps to, in order: the knight stays where it is, and each square tapped gets the number of its jump (1, 2, 3, …) in a blue disc. The app checks that the route is shortest, and records the time. A tap on a square that is no knight jump away is taken for a slip of the finger, not for an answer: the square shows red for a few seconds and the route goes on. A jump made cannot be taken back. After a miss one shortest route is shown on the board, all its numbers at once; a square jumped to by mistake has a red ring. The route is not played again. The route is named above the board in the place and size a square's name has in the square drills, so the board is where it was in them. The line above shows the block's one limit: the time left, or the routes done of all. In Practice the routes done are not shown, and a run limited by time shows its countdown in the line above. There is no Next: the next route comes by itself, at once after a right answer and three seconds after a miss, once its shortest route was shown. After the gate is met, only routes of 4 or more jumps are set.

**Mate in 1.** Reviews due today first (oldest first, unlabeled), then new positions in the set's sequence up to today's limit. The time is taken from when the position appears and is not shown while you think; the first move is the answer. Right: time shown. Wrong: a miss; the solution is shown, you play it once, and the position returns at the end of the block for an ungraded retry. The position then stays on the board until you tap Next. Each graded answer sets the next review date.

**Tactics.** Same mechanics over whole lines; the app plays the opponent's moves, one wrong move is a miss, the clock stops on your last move. Until the tactics gate opens the block is left out of the session, own-game positions included, and its minutes go to Calculation, up to its cap. From then on it also runs the themes as the routine sets them out: Learn, Mix and Maintain, probes and fading, with your puzzle rating and each theme's rating worked out by the Glicko-2 method.

**Calculation.** The board is locked: nothing moves until you commit.
1. Enter your first move by tapping its two squares; it appears as an arrow and in notation. The moves stand under the row of Commit and Hint as a list with their numbers: your first move, then a row for each reply with your answer to it, in the order they were written, and an empty row for the next one. The place the next two squares fill has an amber border; a tap on a move of yours takes it up again, and × at the right end of a row removes it. The arrows of your moves are green and those of the opponent's are blue; the general answer is a paler green while another line is written. A move that mates is written with the sign of a check: whether it is mate is for you to judge.
2. Add a line for a reply: tap the opponent's reply, then your answer. After your first move the editor waits for this, and after each line for the next one. A reply that has its answer already leads to that answer.
3. Enter one general answer where it saves lines (the threat, or the mate that follows most replies): tap "any other" in the empty row, then your move. Its position is not known, since the reply is open, but the piece has to be one of yours: the other side's move is refused there. It is written with its piece like any move, as the moves before it left the board, and without the sign of a check, which depends on the reply; with both its squares where only the reply makes it possible.
4. Commit, at the left under the board, or press **Hint**, at the right of the same row, if you have no first move: what follows is no longer calculated, so you find the solution on the board, with the piece that moves marked. The position has no result until its last move was made, by hand or by Hint, and is then Found; a wrong try only goes back. Left before that, it does not count and comes back. Pressed again, the move is shown as an arrow; pressed a third time, it is made, and the other side replies. At the next position Hint starts over with the piece. The solution is written out only once it was played. The time spent is not shown, and there is no limit to it. A move that is not legal is refused between Commit and Hint, so that the list under them never moves. On a phone the board and that row stay where they are, and only the list scrolls.
5. The app goes through every legal reply with its own mate solver, so any first move that forces the mate is right, not only the one the set gives:
   - a specific answer that mates: covered;
   - no specific answer and the general answer mates: covered;
   - neither: you are asked to find the mate now;
   - a specific answer that does not mate, or a wrong first move (the refuting reply is shown): Missed.
6. Outcome: **Calculated** when every reply was covered; **Found** when at least one had to be found on sight, or the solution was found on the board after a hint; **Missed** otherwise. On screen they read "Correct", "Found on the board" and "Wrong".
7. What is played on the board after that is only what was wrong or left out:
   - Calculated: nothing. The line is shown on the board move by move, the set's main line or, after another good first move, the one you wrote, and its end stays there. Next is there at once. The block's clock stands still meanwhile.
   - Lines left out: each of them, and nothing after them. The board stays as the last one left it.
   - A written line that does not work, or a wrong move while finding one: Missed, and the right move is then found on the board where it went wrong, a wrong try only going back. Lines still left out follow.
   - A wrong first move: the set's solution is played through.
7. Returning positions (14 days after Found or Missed) come first, then new ones in the sequence of their set. While you are below the band, the next new one is the first in that sequence whose first move is a check; the ones passed over keep their place and are taken once you are back in the band.

The app solves mates in 2 and 3 itself, so no engine is needed here.

**Endings.** You play the winning side; after each of your moves the app asks the tablebase for the reply that resists longest. Par is the tablebase's shortest mate from the start position; on screen it is called just that, the shortest mate ("Solved in 16 moves (avg. 8.2 s per move). The shortest mate takes 13."). Your moves and thinking time per move are counted and graded Good, Fair, Slow or Failed (also failed: stalemate, losing a piece, 50 moves). Once a position has its result there is nothing more to do with it in the routine: no solution is shown and the moves cannot be stepped through, since an ending is looked into in Practice. The way out is **Hint**: it stands at the right under the board, makes the try Failed and leads through the move that mates soonest in its three steps; the ending can then be played on with hints, and Next leaves it at any time. Only where the tablebase cannot be asked does a position have Skip, beside Try again: it leaves no grade and keeps the position in the queue. Order: reviews due, then the current ending's fixed positions, then the 3 extras: random positions failed earlier that are due again (the one longest due first, of whichever ending, each in a form the position allows), then fresh ones. A returning extra is a review: it is also played on a day with reviews only, and when no ending is current. The next ending opens on the routine's gate.

- **Where the tablebase is.** For a lone king against a king and one or two pieces, with no pawn, the tablebase is on the device: all five elementary mates are of this kind. The app builds the table of an ending itself, backward from the mates, the first time a position of that ending is asked about. That takes a few seconds, in the background, once on each device: the table is then kept in the browser's storage, apart from the record. A table for two pieces holds about 8 MB. Any other ending is asked of the Lichess tablebase, one request per position, and so is everything if a table cannot be built.
- **Only your thinking is timed.** The block's clock and the session clock stand still while the tablebase is asked, whether that is a table being built or a request on its way, and while it cannot be reached. The time per move that is graded never counted the waiting.
- **Without a connection** the endings with a table on the device are played as usual. Before a position of any other ending the block says that it needs a connection and is offered as skipped.

**Mixed test (consolidation).** 20 items, unlabeled: seen pattern positions plus 2 or 3 from endings already passed, each graded and rescheduled as in its own drill.

**Scheduling and guards.** Review dates come from the FSRS method (the `ts-fsrs` library) with the config's target recall and longest gap. The backlog guard per block, the recall guard, the retire rule for tactics, and "mastered" are computed from the log exactly as the routine states them. A position of any drill leaves the schedule when an attempt makes it mastered: the test is made once, right after the attempt, on the gap the scheduler would give. In the checkpoint it is then marked as a retired puzzle is, with no review date and no card, and it counts as mastered for as long as it stays off the schedule. Right within its target again in the mixed test, it stays off; missed or slow there, it is scheduled afresh. A random ending position is known by its FEN, which is its Id in the record and in the checkpoint; it gets a line in the checkpoint only when it is failed.

**Flipped and mirrored repeats.** When a position returns for review it is shown as stored, with colors swapped, or mirrored left to right, picked at random among the forms that are legal for it. Swapping colors is always possible; mirroring needs a position without castling rights. The solution is transformed with the position. The position keeps its Id and its schedule, and the attempt line records which form was shown. This applies to mates in 1, tactics, own-game positions, returning Calculation positions and ending reviews. A first showing is always as stored.

### The levels that open later

The routine grows by gates. This part defines what each later level shows, how it is answered, and where its material comes from. Gates and targets are the routine's and live in the config.

#### Vision levels 2 to 7

Squares, lines, knight routes and piece lists are geometry: the app makes those items itself and nothing is stored. Flash and blindfold mates need real positions. They take them from your position sets, and only from positions the routine has already shown you, so nothing is given away before its own drill. Sequence needs opening moves, which it takes from `sets/openings/`.

| Level | Drills, each with its own gate | What is shown | Answer | Where the items come from |
| --- | --- | --- | --- | --- |
| 2. Lines | Diagonals and Ranks, each from White's and from Black's side | An empty board without coordinates; a line named by its end squares: "c1 to h6" | Tap its squares in order | Made by the app: every diagonal of 3 or more squares and every rank, in both directions |
| 3. Reach | One | A piece list as text, no board, and one yes-or-no question: is it check; does the piece on b3 attack g8; is the piece on d5 defended | Yes or No | Made by the app: random legal placements. One piece besides the kings at first; one more each time 90% of the last 20 answers were right, up to 6 |
| 4. Hidden knight routes | One | Start and target square named, no board | Each square of a shortest route, by file and rank keys | Made by the app, as in Knight routes |
| 5. Sequence | One | The starting position, frozen, and the first moves of an opening in notation: 2 moves at first, then 3, 4 and so on up to 8. A move is a turn of each side, so 2 moves are four turns and 8 moves are sixteen | About the position after those moves: tap a square, or pick a piece | Lines from `sets/openings/`, drawn at random among those long enough for the current step. One step up each time 85% of the last 30 answers were right |
| 6. Flash | One | A position for 5 seconds, then an empty board and 3 questions | As for Sequence | Set positions already shown, from any set, endings included, chosen by their number of pieces. It starts at 4 pieces and grows step by step to full boards: up to 4, then up to 6, 8, 10, 12, 16, 20, 24, 28, and finally 29 to 32. One step up each time 85% of the last 30 answers were right |
| 7. Blindfold mates | Mate in 1, and mate in 2 | A piece list as text, no board | The mating move, by keys for its two squares. For a mate in 2: your first move, the app names a reply, you enter the mate | Positions of your mates-in-1 and mates-in-2 sets that the routine has already shown you, those with the fewest pieces first |

- **Questions for Sequence and Flash** are made by the app from the position, and only where the answer is unambiguous: "Where was the black knight?" when there is exactly one (tap the square); "What stood on f6?" (pick a piece, or nothing); "Which piece was undefended?" when exactly one is (tap it); for Sequence also "What does the bishop attack?" (tap every piece it attacks) and "Is it check?".
- **Runs** are 2 minutes for levels 2 to 4 and 5 minutes for levels 5 to 7, as the routine says. A drill and side passes on its own; a level opens when the one before has fully passed.
- **Levels that grow in steps** (Reach, Sequence, Flash) are passed at their last step: the gate counts only once the drill has reached 6 pieces, 8 moves or full boards.
- **Targets.** Tapping or keying an answer can be slower than saying it. Each drill's time target starts at the routine's figure (4, 6 and 5 seconds for levels 2 to 4) and has its own config value, as Name square already has.
- **Knight routes block.** When level 4 becomes the current level, the Knight routes block retires. Hidden knight routes has its own minutes, as every Vision drill has.
- **Passed drills** are checked on consolidation days, in rotation, as the routine says.
- **Time steps.** A square drill has a list of times in the config. It passes at the first. From then on each check measures it at the step after the last it met, and the checkpoint keeps how many it has met. A check that meets the step takes it; one that misses brings the drill back into the daily block until it has met the step on `slipped_pass_days` days. Its runs, their weights and the Progress boards are all measured at the step it is asked for now. Since checks fill half the block at most and a drill that is back takes one run, the current level always keeps at least half the block.
- **Which shown positions, for Flash and blindfold mates.** Those the routine has finished with come first: tactics puzzles that were retired and Calculation positions that were calculated. They have no review date left, so an extra look cannot disturb the schedule. Positions still under review are used when the finished ones do not offer the wanted number of pieces.
- **Flash grows gradually.** Every step is taken in turn and none is skipped. The small steps are fed mostly by ending positions and sparse mates, the large ones by middlegame puzzles. If the positions shown so far do not yet include enough of a step's size, the drill stays on the step below until they do, and the Vision card says which size is missing.
- **Opening lines** come from `sets/openings/`, which you fill with `training import openings/lichess.pgn --source openings`, with lines of your own, or both. Sequence cannot run while that set is empty, and its last step needs lines of 8 moves. The app says so from the day level 4 opens, and `check` reports it too. The lines are drawn at random, as Vision draws its squares: they are not worked through in file order and not scheduled.

#### Calculation levels and win material

- **Mate in 3.** Two cycles. The line editor goes one reply deeper: your first move; for each reply, your second move; for each second reply, your mate. A general answer may stand at either depth. The app checks every reply at both depths with its own mate solver.
- **Blindfold levels.** The board is hidden after 10 seconds (mate in 2) or 15 seconds (mate in 3). Lines are entered by keys for each move's two squares. The board comes back for the comparison.
- **After a climb,** positions still returning from the level below come first in the block, with their own depth and board, as the routine says.
- **Win material.** After the mate-in-2 gate, every third Calculation block is a win-material block, counted apart from the mate levels.
  - *Positions:* Lichess puzzles in which you play two moves (theme `short`: your move, a reply, your move) and win material without mating (theme `advantage` or `crushing`, not `mate`). About a third of the Lichess collection fits. They are imported with `import` into `sets/win-material/`, a rated set filed by rating range like the benchmark.
  - *Choice:* rated a set distance below your puzzle rating (a config value, starting at 250 as in Mix), taken in the file's sequence.
  - *Protocol:* the same as for mates: first move, an answer to every legal reply, commit.
  - *Checking:* the puzzle's first move is right, and so is any other first move after which the engine still gives you the advantage asked for, since a position may have more than one good start. Against the puzzle's own reply to its own first move, the puzzle's second move is right. Against every other reply, an engine judges your answer: it holds if the engine still gives you at least the advantage set in the config, starting at two pawns' worth.
  - *Outcome:* Calculated, Found or Missed as for mates, with "keeps the winning advantage" in place of "mates". The results have their own figure over the last 40, do not count toward a level's gate, and do not move your puzzle rating.
- **The engine** is Stockfish built for browsers, under GPL v3 like the app. It is bundled with the app, so it works offline. It uses the single-threaded build, because GitHub Pages cannot send the headers the multi-threaded one needs. Each reply gets a fixed budget (a config value, starting at 0.3 seconds), so a position with 30 replies is checked in about 10 seconds while you play through the solution. Two drills use it: win material, to judge your answers, and drawn endings, to choose the attacking side's moves.

#### Pawn endings

- **When.** Once the queen and rook endings are passed. From then on the Endings block has two tracks, the remaining mates and the pawn endings, and takes new positions from each in turn. Each track opens its next ending on its own 80% gate.
- **Which.** Four endings in this order: king and pawn against king; queen against a pawn on the 7th rank; Lucena; Philidor. Each is a set file of start positions in `sets/endings/pawn/`, written by you like any ending file. The `Result` tag of each position states the task.
- **Won positions** are played like the mates, against the tablebase's longest defense. The attempt stops at mate, or as soon as the position has become an ending you have already passed and is still won: after promoting, for example, when king and queen against king is left. Par for the attempt is the perfect-play distance from the start to that stopping point, and the routine's grades apply to it unchanged.
- **Drawn positions** are played from the defending side; the app plays the attacker.
  - *The attacker's move:* chosen by the engine already bundled for win material, playing for a win with its usual budget per move. It runs on the device, so it costs no request.
  - *The verdict on your move:* from the tablebase, one request per move, the same as in every other ending. The engine never judges you.
  - *Failed:* a move of yours that turns the draw into a loss. The saving move is shown.
  - *Held:* the game reaches a dead draw (stalemate, the last pawn gone, a third repetition), or you have made a set number of moves without error (a config value, starting at 15).
  - *Grades:* Fair when held; Good when held at under 3 seconds a move; Failed otherwise. There is no Slow for a draw.
- **The tablebase is enough.** It knows the result and the mate distance of every position with up to five pieces, and the largest of these endings, rook and pawn against rook, has five.
- **Extras.** King and pawn against king, and queen against a pawn on the 7th, get the 3 fresh extras, generated from the material and the wanted result as given in the config. Lucena and Philidor get none: positions of that shape cannot be drawn at random.

#### Benchmark and schedule tuning

- **Benchmark.** Every 4th consolidation session it replaces the mixed test: 20 puzzles not seen before, from `sets/benchmark/`, within the rating range fixed once in the config, in the files' sequence, each with the same time limit. They are imported with `import` without a theme. They are never scheduled and never shown anywhere else. The Sets screen warns ahead of time when fewer than 20 unseen ones remain.
- **Schedule tuning.** The routine tunes the review schedule to your own recall "later". The scheduler works from a set of numbers that describe how fast a position fades from memory and how much each right answer strengthens it. The scheduling method, FSRS, is an open-source project that is also used in the flashcard program Anki. Its authors publish a default set of these numbers, fitted to a large public collection of Anki users' review histories. Those people have nothing to do with this app, which has one user and shares nothing: the defaults are simply constants that come with the method. They are written into `config/scheduler.yaml` when the data repo is set up, so that the app holds no numbers of its own here either. With them your real recall may settle above or below the 90% the routine aims for: above means reviews come sooner than you need, below means you forget more than intended and may trip the recall guard. `training tune` fits the numbers to your own record with the FSRS project's optimizer, writes them to `config/scheduler.yaml`, and rebuilds the checkpoint so that every next review date follows them. Past attempts and grades are not changed. You do not have to remember it: the data repo's daily Action runs it when it is due. It is due for the first time when the record holds 1,000 graded reviews, and again each time that number has doubled since the last tuning (both are config values), so a few times in the first year and about once a year after that. The file records the date and the number of reviews it was fitted to. Until the first tuning it keeps the published defaults. `training tune` on the PC does the same by hand.

## 8. Progress, Sets and Practice

**Progress** opens with where the routine stands, and then shows one card per line of the routine's "What to watch" table:

- Levels: the Vision level of the routine's seven, the tactics themes opened of all in the waves, the Calculation level of its four, and the ending in hand of the routine's order
- Training time: active minutes per session against the daily figure, the current cycle's time and the sessions done in it, the aim for a session
- Recall on reviews over 30 days against 90%, with its trend, and the number of misses
- Positions mastered, by collection, with the change since the last cycle
- Vision: each drill's progress toward passing (days passed out of 3) and what a day counts at, knight routes likewise, then a board-shaped heat map of slow and missed squares for each drill and side. Above each map, one figure to a line: the drill as its screen names it ("Find square: White"), the answers, the success rate, the average answer time (an answer counting as the cap at most, as in the gate) and the target answer time asked for now. For the later levels: each drill's step (pieces or moves)
- Mate in 1: the new positions played (the last 100 at most) and the success rate on them, then how many new positions a session brings at that rate
- Tactics: what opens it; once it is open, your puzzle rating and each theme's rating and phase
- Calculation: share calculated over the last 40 new positions, split into calculated, found and missed, as a bar with a legend and as three numbers in the bar's colors, "Positions: 20 (15/3/2)", then the number of days they were played on, "Period: 2 days"; what opens the next level; win-material results apart from the mate levels
- Endings: one line per ending with how many of its positions are played and how many stand at each result (Good, Fair, Slow, Failed); the one in hand and the ones passed are marked
- Review load for the next 7 days per block, against the backlog guard
- Mixed test (rolling over the last 4 cycles), the benchmark score, game rating, with a screen to add, change and remove its entries (a date and a rating each), kept in `ratings.csv`
- Guards: whether a backlog or recall guard is active and what today's new-item limits are
- Danger Zone, last on the page, for operations on the record that cannot be undone, each in a section of its own. The only one so far, "Erase data record", erases the record, so that the routine starts from scratch. The button opens a confirmation in its place, which says how many sessions and positions are erased, and the word "erase" has to be typed before the red button works. Once it is done the section is back as it was, with "Record erased" under it; if it fails, the confirmation stays and says why

**Misses** lists the misses of the routine's position drills, one line for each: Mate in 1, Tactics (own-game positions included), Calculation and Endings, with their positions of the mixed test. A miss is a graded attempt that was answered wrong, given up or failed, or a Calculation position found on the board: the exercise was to calculate it, and that failed. A slow answer is none, nor is a skipped ending or the second try of a day. A line shows the date and time, the drill, the collection, what the record noted (the move played, the line that failed, how the ending was lost) and the time taken.

- **Narrowing.** By drill, and by a first and a last day. The two days open on the last 30 days, however far the record goes back, and an emptied field goes back to its day. The first day may lie before the record; it is never later than the last, nor the last earlier than the first or later than today.
- **Order.** The latest miss first. A click on a column's heading puts the list in that column's order, a second click turns it around.
- **Scrolling.** The list grows as its end is reached. The device keeps the record of the last 30 days; older months are fetched one at a time as the list reaches them, and all at once where the order or the first day asks for them. A month fetched is kept on the device.
- **Practicing.** A click on a line opens that position alone, in the form it was missed in: a set position by its Id, a random ending position by its FEN. It runs as in Practice and nothing is recorded; the arrow at the top left leads back to the list, which stands where it was left. The line is the only way in: it has no button of its own.

Practice draws nothing from the misses by itself: a missed position is practiced again when you pick it here.

**Sets** lists each collection with its files and counts (total, unseen, in review, mastered, retired; totals are marked "at least" until the background fetch has every file), the date of the last data commit, the repo's size with its growth per year, and, only when there are any, the errors `training check` finds. Positions can be browsed on a board; solutions of unseen positions stay hidden unless you ask. **Update now** fetches every set file that changed, and reads the files with an error again.

**Practice** is a selection screen with one tile per drill, under four headings. Vision: Find square, Name square, Square colors, each later Vision drill already opened, and Knight routes (a block of its own in the routine; here it stands with the other board-vision drills). Patterns: Mate in 1 and Tactics. Calculation: each level already opened. Endings: every elementary mate of the routine's order, open from the first day whatever the routine has reached. A heading with nothing opened yet shows one grayed-out tile, so that every drill of the routine can be seen from the first day.

A tile opens the drill's own screen, which holds its options and Continue. Every drill has the same Limit part: Positions, Time or None, and under it the numbers or the times to choose from (a run without a limit goes on until you stop it; Vision and the endings have no limit by positions). Find square, Name square and the later Vision drills open with 2 minutes, Square colors and Knight routes with 5, an ending with 2 for each position, and the others with 10 positions. A drill keeps its own choice until you leave Practice. The other options are Side, the one at the bottom, for the drills trained from both sides, and for positions the collection or theme. Continue leads to the drill itself, which waits for Start as it does in the routine: the line above it, an empty board, and the clock at rest. Both buttons stand in one place, at the bottom of a phone's screen, as wide as the drill. The line above a drill is the routine's; that nothing is recorded is said on the selection screen only. When the run is over the same screen shows its summary under the options, ready for another run; the summary is dropped when you leave. The way back is always in the same place, an arrow at the top left beside the title: from the drill's screen it leads to the tiles, from a drill that waits for Start back to its options, and during a run it stops the run and leads to the drill's screen. The Escape key does the same. On a wide screen the board is in its place the whole time; on a phone it appears with Continue. Set positions come only from those the routine has already shown you, so that Practice never spoils a first try. The endings need none: each practice position is new, a random placement of the ending's pieces that is won and among the hardest, made the way the routine makes its fresh extras, with either side as the winner, so there is no end to them. The pieces are read from the ending's name in the config (`two-rooks`, `bishop-knight`), so no set file is needed. Nothing is recorded.

**Endings in Practice.** An ending has no limit on the run: one position follows the other until you stop. **Next**, at the top right, appears once the try at the position is over, solved or failed, and brings a new position. The limit is on each position: none, or a time of 1, 2, 5 or 10 minutes of your own thinking. The clock above the board is the position's own: it shows the thinking time of the first try, or what is left of it, and stops when the try is over. The positions are counted in the summary only. There is no "I don't know" and no Skip, since nothing is recorded.

- **The first try** goes as in the routine: you play the winner, the tablebase answers with the defense that resists longest, and the moves are counted against par. It ends with its result, also when the time for the position is up.
- **Exploring.** The moves made are kept as one line, written under the board. A click on a move, the two buttons at the left of the row under the board (a move back, a move forward; Hint stands at the right of that row) or the arrow, Home and End keys go to any position of it. The four buttons are there from the start. Another move made where one was already made takes its place, and the moves that followed are dropped: only one line is kept. Looking back does not end the try, but a move taken back does: such a move, made before the try has its result, makes it a failed one ("Move taken back").
- **Either side can be moved.** From any position you can make another move for the side to move, the defender included. A move of yours is always answered: by the reply already on the line, where you made the same move again, or else by the best defense.
- **What the tablebase says.** While exploring, the position on the board is shown with its verdict: mate in so many moves, a forced win where the tablebase gives no count, or a forced draw.
- **Hint** is for the position on the board, whichever it is, as long as there is a move to make in it. The first press marks the piece of the best move with a green contour: the move that mates soonest, or for the defender the one that resists longest. A second press in the same position shows the move as an arrow, and a third makes it. A move of the winner is answered as if you had made it yourself. The marks go when the board shows another position. Asked for before the try has its result, a hint makes the try a failed one ("Hint used"). There is no button that shows the whole solution at once.

**Settings** holds, besides the data store and the block limits, four choices that belong to the device, all off at first: *Allow drag-and-drop* (a move is always made by tapping the piece and then its square; with this on, a piece can also be dragged), *Show legal moves* (the squares a picked piece may go to are marked), *Use figurines in notation* (moves, solutions and lists of pieces are written with the pieces' symbols instead of their English initials, drawn like the board's own pieces from a small font the app carries; the record and the set files keep the letters) and, on a device that can speak, *Use voice* (Find square says each square's name as well as showing it).

## 9. Security

- **Token.** A fine-grained token limited to the one data repo with the single permission "Contents: read and write". It is typed in once per device and kept in that browser's storage. It is sent only to `api.github.com`.
- **The page loads nothing from elsewhere.** No analytics, no external scripts or fonts; a content policy restricts network calls to GitHub and the Lichess tablebase.
- **If the token leaks,** the damage is limited to that repo, whose history can be restored; revoke the token and enter a new one.
- **The Action's own access.** The data repo's Action uses the access GitHub gives every Action to its own repo, with writing allowed for the tuning commit only. It uses no token of yours and none is stored for it.
- **Optional hardening.** All your GitHub Pages sites share one web address, so they share browser storage. Serving the app from its own subdomain would separate it. Not needed unless you host other pages there.
- **iPhone and iPad.** Safari clears a site's storage after a week without visits unless the app is installed to the home screen, so installation is part of setup there.
- **The blur iOS draws at the top.** In an app installed to the home screen, iOS 26 and later blur the top of the page, well below the status bar, unless the page has a fixed element at its top edge to take a plain color from. The app has one for that purpose alone: a band 12px high in the page's color, present only in the installed app on iOS.

## 10. Look

- Dark interface in the manner of chess.com: charcoal page, slightly lighter panels, little chrome, the board as the largest thing on screen.
- On a phone the parts of a drill screen stand on the page itself, not in panels: the edges and padding of a panel cost width and height that the board and the keys need. The keys of Name square reach nearly from edge to edge (42 points wide each on the smallest iPhone, against 35 in a panel). A wide screen keeps the panels.
- Brown board (light `#f0d9b5`, dark `#b58863`) in a darker frame (`#6d4c33`) with the Merida pieces as vector images. The coordinates are in the frame, rank numbers on the left and file letters at the bottom, so no piece covers them; the frame stays when they are hidden, so the board is one size in every drill. The squares of a move made are not colored. A square that is colored (a right or wrong tap, the piece picked up, the dots of its legal moves) has the same color on a light and on a dark square: the colors are solid, so nothing of the square shows through. The Merida set shipped by Lichess is licensed GPL v2 or later, so it can be bundled.
- An amber accent for actions instead of chess.com's green; green and red are kept for right and wrong. Words in these colors are lighter than the marks and bars, so that they read easily on the dark page (a contrast of 5.5 to 1 or more).
- System font for text, fixed-width digits for clocks. A duration is written in hours, minutes and seconds ("6.4 s", "2 min 7 s", "1 h 55 min"): a part that is 0 is left out, a measured time has a decimal only under a minute, and training time is told to the minute. Its spaces, like the one between any number and its unit, never break at the end of a line. A running clock shows 4:05, and a table column or a chart of minutes holds plain numbers.
- Beeps with a vibration: one for a position solved, two for a drill complete, three for the routine complete; switchable. The iPhone gives a page no vibration to ask for; the app does the one thing a page can do there, which may not be felt.
- While the app waits for work in the background it shows the throbber, not a line of text.

## 11. Technology

| Part | Choice |
| --- | --- |
| App | React, TypeScript, Vite; static output |
| Board | Chessground (touch and mouse, arrows, highlights) |
| Chess rules, FEN, notation, PGN | chessops |
| Scheduler | ts-fsrs; the FSRS project's optimizer for `training tune` |
| Engine, for win-material answers and the attacker in drawn endings | Stockfish built for browsers, single-threaded |
| Config and its checking | yaml, zod |
| Device storage | IndexedDB |
| Offline and install | A service worker and manifest (vite-plugin-pwa) |
| Charts | Small purpose-made SVG components; no chart library |
| Tests | Vitest for the rules; Playwright for a few whole flows against a fake data store |
| Publishing | A GitHub Action builds, tests and deploys to Pages on every push to `master` |

The code is split so that the routine's rules are plain TypeScript with no screen or browser in them: reading sets, replaying the log, scheduling, guards, gates, planning the day, grading each drill. That part is what the tests cover and what the `training` command reuses.

### App updates and data format versions

- **How an installed app updates.** At every start with a connection, the app asks GitHub Pages whether a newer version is published. If so, and no session is open, it loads the new version before showing Routine. It never switches version in the middle of a session: an open session is finished on the version that started it, and the update is applied at the next start.
- **Opening the app.** The app shows only a throbber until it knows where it stands, so that no screen is drawn from the device's copy and then drawn again. It waits for three things: whether a newer version is published (and, if one is, for that version to load), the store's first answer, and the record read with what that answer brought. Without a connection none of this is waited for. With a slow one the app goes on after a few seconds with what the device holds (4 seconds for the version check, 5 for the store, and up to 30 for a newer version that is already on its way).
- **Which version did what.** Settings shows the app's version, and so does the Routine page, in small print at its bottom right, so that an update is noticed at a glance. Each line of the session record carries the version that wrote it.
- **The data store has a format number,** in `config/profile.yaml`. It changes only when the layout or the columns of the record, the checkpoint or the config change in a way an older app could not read.
- **App older than the data:** it refuses to read or write, says that an update is needed, and updates itself as above. This arises only when a device has been offline since the format changed.
- **App newer than the data:** it reads but does not write, and asks you to run `training upgrade` on the PC. That command rewrites the record, checkpoint and config to the current format in your clone, in one commit that you push. Each device continues once it sees the new number.
- **Order of a format change:** publish the app, run `training upgrade`, push. No device ever writes the old format into a store that has the new number.

### Tooling without a system-wide Node.js

Node.js is needed to build and test the app, and to run the `training` command, which is TypeScript compiled to JavaScript. It is never installed on the machine itself. There is one environment, inside the app repo's folder; the data repo holds data and nothing else:

- A Python virtual environment in `.venv/` (ignored by git), created with the system Python.
- `nodeenv`, installed into that environment, downloads a pinned Node.js into it. Activating the environment puts `node` and `npm` on the path for that terminal only.
- `requirements-dev.txt` pins nodeenv and any Python tools; a `.node-version` file pins Node.js.
- **One script per shell does all of it:** `scripts\env.cmd` for Windows cmd and `. scripts/env.sh` for bash. It creates the environment on a fresh clone, updates it when a pinned version changed, and activates it in that terminal. npm's cache and anything npm installs with `-g` are kept inside `.venv/` too.
- Once the project is set up, the script also runs `npm ci` and makes `training` available in the activated terminal.
- **The data repo has no environment of its own.** Activating an environment affects the terminal, not a folder. You activate the app repo's environment, go to your clone of the data repo, and run `training` there: it works on the data repo it is run in, or on the one named with `--data`. It is always the code of your clone of the app repo, with nothing to package or install. The data repo therefore needs no scripts, no `.venv/` and no `package.json`.
- The GitHub Actions for publishing the app and for checking the data repo run the same script, so the build server and your PC use identical versions. The data repo's Action checks out the app repo at a pinned version first.
- Dev tools that are not part of the app may be written in Python: for example the script that generates and checks the sample ending positions.

Deleting `.venv/` and `node_modules/` removes every trace.

JSON in the app repo: `package.json`, `tsconfig.json` and the installable app's manifest must be JSON because the tools and browsers that read them accept nothing else. Everything the project itself defines is YAML.

## 12. Milestones

**The rule.** You never train on a version of the app in which a gate can open onto a level that is not built.

### How early each part of the routine can be needed

Counted in sessions from your first one, for someone who passes every gate at the first chance. These are the routine's own minimums: nobody can get there sooner, however well they do.

| Earliest session | What can open | What sets the minimum |
| --- | --- | --- |
| 1 | Vision level 1, Knight routes, Mate in 1, own-game positions, Calculation at mate in 2, the first ending | |
| 2 | Flipped and mirrored repeats | The first reviews fall due |
| 4, 7, 10 | Vision levels 2, 3 and 4; level 4 retires the Knight routes block | Each level is passed on 3 separate days |
| 6 | Consolidation: mixed test, cycle review, checks of passed Vision drills | Every 6th session |
| 6 | Calculation at mate in 3, and win-material blocks | 40 new positions at 10 a session at most, over at least 5 days |
| 7 | Tactics themes and your puzzle rating | 100 new mates in 1 on at least 5 days; session 6 takes no new material |
| 13, 16, 19 | Vision levels 5 (Sequence), 6 (Flash) and 7 (blindfold mates) | 3 days per level |
| 16 | Schedule tuning | 1,000 graded reviews at 65 a session at most |
| 19 | Calculation at mate in 2, blindfold | Vision's Flash level (level 6) must be passed first |
| 24 | Calculation at mate in 3, blindfold | A further gate of at least 5 days |
| 24 | Benchmark | Every 4th consolidation session |
| Depends on your files | Pawn endings | Every start position of the queen and rook endings must be played, at 10 a session at most and none in a consolidation session. With 160 positions in those two files, not before session 19 |

Almost everything can open within the first four weeks, so there is no small core that is safe to train on for long. The work is therefore cut two ways: into build stages, each of which can be checked on its own, and into two releases whose boundary comes from the table above.

### Release 1: everything that can be needed in sessions 1 to 12

1. **Foundations.** License changed to GPL-3.0-or-later; project set up with tests and automatic publishing (the Python environment with nodeenv and its `env` scripts are already in place); app shell, navigation and the board with Merida pieces; the `training` command with `check`, `add` and `fix`, and the data repo's Action; the data repo's config files and README; a few made-up positions per drill as test material in the app repo.
2. **Data store.** The connect screen (provider, repo, token, device label) behind a provider interface with GitHub as its one implementation, reading with the device cache, the write queue and sync, the Sets screen, app updates and the data format number.
3. **Day-one drills.** Vision level 1, Knight routes, Mate in 1, Tactics for own-game positions, Calculation at mate in 2 with the line editor and mate solver, the five elementary mates with the tablebase and fresh extras, flipped and mirrored repeats; all writing to the record.
4. **Session.** Day planner, clocks and pause, block limits by time or by positions with their Settings table, scheduling, guards, gates, consolidation with the mixed test and cycle review, resuming on another device.
5. **Levels that can open by session 12.** Vision levels 2 to 4 and the retirement of the Knight routes block; tactics themes with Learn, Mix and Maintain, probes, fading, your puzzle rating and theme ratings, and the `import` command; Calculation at mate in 3; win-material blocks with the engine.
6. **Progress and Practice.** The dashboard and the Practice screen.

### Release 2: everything that cannot be needed before session 13

7. **Vision levels 5 to 7.** Sequence from the opening lines in `sets/openings/`, with the openings source of `import`; then Flash and blindfold mates from set positions already shown.
8. **Calculation, blindfold levels.** Mate in 2 and mate in 3 with the board hidden.
9. **Pawn endings.** The second track in the Endings block, drawn positions played from the defending side, and the tablebase check of each position's `Result`.
10. **Benchmark and schedule tuning.** The benchmark in place of the mixed test, and `training tune` with its automatic run in the data repo's daily Action.

### When training starts

- **By default, after release 2.** Every level of the routine then exists before your first session, so no gate can open onto something unbuilt, whatever your pace or mine.
- **Release 1 is complete for sessions 1 to 12, on one condition.** Pawn endings open when the queen and rook endings are passed, and how soon that can happen depends on how many start positions those two files hold. With more than 100 between them it cannot happen before session 13. You could then start on release 1; release 2 would have to be published before your 13th session, which is a deadline, where the default is a guarantee.
- **Trying things earlier.** Each stage is published when it is done, so you can try it. Before your real first session the trial is wiped with the reset at the bottom of the Progress page.
- **Your positions.** Before the first session you add your mates in 1, 2 and 3 and your endings with `training add`, before session 7 at the earliest the first tactics and win-material puzzles with `training import`, and before session 13 at the earliest the opening lines. The app's Sets screen and `training check` both say when a set that a coming block needs is empty.

Not part of the routine's levels, and in neither release: a light theme, and data store providers other than GitHub.

## 13. Choices I made that you should check

None of these came from you, except where an item says so. Items 1 to 37 were accepted by you on Dec 6, 2026, and items 38 to 54 on Dec 7, 2026.

1. **Board side.** In position drills the side to move is at the bottom.
2. **Calculation, general answer.** If your general answer does not mate against some reply, that reply counts as unanswered (you find it on sight: Found), not as a failed written line (Missed). A *specific* answer that fails is Missed.
3. **Ending extras.** Fresh extras are graded and logged and not counted in the 80% gate. A solved one never comes back; a failed one is scheduled (decision 58). "Near-maximum par" is a config value, proposed at 80% of the ending's longest par.
4. **Pause.** Pausing during a timed item voids it and it returns later.
5. **Record files per day.** Attempt and Vision records are one file per training day instead of one per month, so that per-step pushes stay small.
6. **Checkpoint.** `state/` is committed once per session. A new device starts from it instead of replaying the record, and you can read review dates and gates in the repo. After correcting an old record line by hand you must run `training rebuild`; `training check` reminds you if you forget.
7. **Vision record.** Every Vision answer is a line in the log (about 300 a day), rather than a summary per run.
8. **Theme.** Dark only.
9. **Coordinates.** Hidden on the board in Vision and Knight routes; a setting elsewhere.
10. **Name square target.** Starts at the routine's 1.5 s but has its own config value, since two taps may be slower than speech.
11. **Midnight.** The device's local clock decides the day.
12. **Own-game positions.** Added by commit like every other set, not through a form in the app.
13. **Later Vision levels.** Settled in section 7: see items 38 to 40 below.

About the block limits and "I don't know":

14. **Knight routes.** You said it benefits from a time limit and also that everything outside the Vision block gets both limits. The plan gives it both (5 minutes, 30 routes); leaving its positions field empty in Settings makes it time only.
15. **Starting maximums.** Only the 30 for Mate in 1 is yours. Tactics 25, Calculation 10, Endings 10, Knight routes 30, and the consolidation figures are my proposals, sized so that the time limit and the maximum are reached at about the same moment at the routine's target pace.
16. **Maximum against new positions.** With a maximum of 30 in Mate in 1, a day with 20 reviews leaves room for 10 new positions even when the new-position limit is 15 or 30. Raise the maximum if new material should not be squeezed.
17. **Retries.** Ungraded retries do not count toward the maximum.
18. **Other day lengths.** Dropped later, see 66: a day has no length of its own.
19. **Backlog guard.** Unchanged: it still estimates review time against the block's minutes. Reviews cut off by the maximum are caught by its other rule, reviews left unfinished 2 days running.
20. **"I don't know" in Endings** counts as Failed. The routine's ungraded Skip that stood next to it is gone (decision 76).
21. **The routine document** now carries both changes, with the same starting maximums as above; if you change a figure there, change it in `config/blocks.yaml` too.

About the sequence and devices:

22. **Sessions under 30 minutes.** A session closed before 30 active minutes does not advance the sequence: the next day repeats its number and type. This follows the routine's "a session counts once it reaches 30 active minutes".
23. **Hand-over granularity.** Moving to another device keeps every finished answer and restarts whatever was in progress.

About the position files:

24. **Ids are stamped by a command,** not typed; a record pushed without one is rejected by `training check`.
25. **No order tag.** A file's sequence is the order of its records in the file. `--after` and `--before` name a place by a record's number in the file or by its Id. The one thing given up is protection against a chess program that reorders games when saving.
26. **A corrected position is deleted and re-entered;** the old one's attempts stay in the record but its schedule is dropped, and the new one starts as unseen.
27. **The solution may be corrected in place,** unlike `Id` and `FEN`. Attempts graded against a wrong solution are not regraded.
28. **No index file; the arrangement of files is the index.** One file per collection, per ending, and per rating range of a theme, replacing the earlier files of 100 positions. Rating ranges of 100 points are my starting value. Several files in one set are taken in name order.
29. **Twins in one session.** When the same position is entered under several themes, the entries are independent, but the app would not serve two entries with the same FEN from different files in the same session, so the second is not answered from fresh memory. Repeats within one file are left exactly where the file has them.
30. **Background fetch of the remaining set files** is on unless switched off, so that totals and offline browsing work.
31. **One input format, no adapters for PGN.** The tools accept only the format of section 3. The one converter in the project is for Lichess, because it is used for every new batch.
32. **Tag names stay as in section 3** (`Id`, `Rating`, `Themes`). A file that uses other tag names, or carries Ids that are not version 7, is brought to the format by you before it is handed to `add`: unknown tags are removed or renamed, and `add` gives every record without a valid Id a new one. The records must already be in the order you want.
33. **Settled: the `training` command is written in this project,** in TypeScript on the app's own code. Nothing from outside the app repo and the data repo is used: no code, tools or files from other projects on your machines.
34. **Mate in 1 lasts two to three weeks.** 306 positions at 15 to 30 new ones a day; after that the block is reviews only.
35. **No random picks from sets.** Every drill takes new positions in its set's sequence, Calculation included, and the routine document now says so. The check-first rule takes the next check in sequence and leaves the others in place.
36. **Every tactics position has a rating,** as the routine requires: it chooses puzzles by rating and computes your puzzle and theme ratings from them. A position whose source gives none gets your estimate: `--rating` writes it with a `RatingDeviation` of 350, so the position is chosen like any other and counts about half as much toward your puzzle rating. The benchmark accepts measured ratings only.
37. **`training` runs from the app repo.** One environment, in the app repo; the command works on the data repo in the current folder, or on the one named with `--data`. The data repo's Action checks out the app repo at a pinned version and runs its `env` script.

About the levels that open later:

38. **Vision levels 2 to 4 are made by the app.** Lines are answered by tapping squares on an empty board, Reach by Yes or No, hidden knight routes by keys. The routine gives one example question per level; the other question kinds for Reach are mine.
39. **Flash uses set positions already shown,** from 4 pieces up to full boards as the routine says; Sequence uses opening lines from the starting position, 2 to 8 moves counted as turns of both sides, from a set you supply in `sets/openings/`. Both as you specified. Mine: the ten steps in piece count, one move per step in Sequence, 85% of the last 30 answers to step up, and the questions listed in section 7.
40. **Blindfold mates use positions of your mates sets that you have already seen,** fewest pieces first, answered by keys.
41. **Time targets for levels 2 to 4** start at the routine's figures but have their own config values, because tapping and keying can be slower than speech.
42. **Win-material positions are Lichess puzzles** of two moves that win material without mating, chosen 250 points below your puzzle rating, checked by Stockfish in the browser at 0.3 seconds a reply, with "still two pawns ahead" as the bar. All three numbers are config values. The results do not move your puzzle rating.
43. **Pawn-ending start positions are written by you,** like every ending file. Lucena and Philidor get no generated extras.
44. **A won pawn ending stops** when it has turned into an ending you already passed, and is graded on the moves up to there.
45. **A drawn ending is held** after 15 moves without error or at a dead draw. The attacking side is played by the bundled engine, and your moves are judged by the tablebase at one request per move. An earlier version had the tablebase choose the attacker's move at one request per candidate, which would have multiplied the requests by about ten.
46. **Two tracks in the Endings block,** mates and pawn endings in turn, is my reading of the routine's "running alongside".
47. **Schedule tuning runs in the data repo's daily Action,** as you chose: first at 1,000 graded reviews, then each time that number has doubled. It rewrites `config/scheduler.yaml` and rebuilds the checkpoint, and can also be run by hand. The 1,000 and the doubling are my numbers. The file exists from the start with the scheduling method's published defaults, so the app itself contains none.
48. **The benchmark has 20 puzzles and no theme filter.**
49. **Flipped and mirrored repeats** apply from the first review and to every position drill; a first showing is always as stored.
50. **Training starts after release 2 by default** (section 12).
51. **Format changes** go through `training upgrade` on the PC; the app never converts the data store itself.
52. **Sequence comes before Flash,** as you proposed: Vision's level 5 is Sequence and level 6 is Flash, in the routine document too. Blindfold Calculation still waits for Flash, as the routine says, so it can now open one level later.
53. **A level that grows in steps is passed at its last step.** For Reach, Sequence and Flash the gate counts only once the drill has reached 6 pieces, 8 moves or full boards. The routine does not say this.
54. **Opening lines can be imported from Lichess's list of named openings,** as a second source of `import`, at your request. It will be run rarely; it is in the project because it shares the download, cache and add steps with the puzzle import.
55. **The elementary mates are answered from tables built on the device,** at your request, so that a move is answered at once and without a connection. Mine: which endings count as small enough (a lone king against a king and up to two pieces, no pawn), building a table on first use instead of shipping it with the app, and keeping the Lichess tablebase for everything else.
56. **Waiting for the tablebase is not timed,** at your request: the clocks of the Endings block, the mixed test and the session stand still meanwhile.
57. **A mastered position leaves the schedule,** at your request, in every drill, own-game positions included: sets can always be added to, so a schedule that only grows would in the end leave no room for new material. The routine's own "mastered" is the rule, with the two numbers the config already has.
58. **A failed random ending position comes back,** at your request: it is scheduled like any reviewed position and, when due, takes one of the day's 3 extras. It leaves by the same rule as everything else.
59. **The misses are browsed on a screen of their own, Misses (first called Log),** at your request, in place of a list of misses on each Practice screen: one list over all position drills, narrowed by drill and by days, in any column's order, the latest first. A line opens its position in Practice. Practice itself draws nothing from the misses.
60. **A completed session can be repeated without being recorded,** at your request, so that the app can be tried more than once a day. A repeat writes nothing, instead of writing lines that every measure would have to leave out, and it shows the morning's positions again, so that no unseen position is spent on it.
61. **A drill that ends by itself waits for Next,** at your request, so that the screen never changes without a tap. Mine: a block whose end follows a tap on its own Next goes on at once, since a second tap would bring nothing; and the end is written when the drill ends, and not at the tap.
62. **The app sets no break and no stand-up prompt,** at your request: the clock runs only while a drill runs, so a rest is taken between drills whenever you like. The break left the block list and the stand-up minutes left the routine's settings.
63. **A block has one limit, its minutes or its positions,** at your request, chosen in Settings with its value, and the line above a drill shows that one: a countdown or a count. Mine: minutes move to Calculation only between blocks limited by time; the backlog guard weighs the number of reviews due against a block's positions where it has no minutes.
64. **Every block waits for Start in its drill's own layout,** in place of a screen between two blocks, as the Vision runs do. Mine: the board is empty until Start, so that no position is seen off the clock, and entering a session from the Routine page leads to that screen instead of starting the drill at once.
65. **Knight routes has no Next, and Mate in 1 and Tactics have Hint in place of "I don't know",** at your request. Mine: after a missed route its shortest route stays for three seconds; a hint is a miss, marks the piece and on a second press its square, as the hint for endings in Practice does; Tactics follows Mate in 1 since both are one screen.
66. **A day has no length to choose,** at your request: the limits of every block are set in Settings, so a choice of 120, 90 or 60 minutes at the start of a day only scaled them once more. The choice left the Routine page, and the lengths and the short-day rules left the routine's settings. Mine: the `length` column of the session and history files stays and is written empty, so that the files keep their shape.
67. **A deleted position leaves the schedule by a file of the record,** at your request: decision 26 said that it does, and nothing did it. Mine: the file names deleted positions as a standing fact, not as an event in time, so that an attempt recorded later by a device with the old set file cannot put the position back; `training fix` writes it, so that correcting a set by hand needs no new step; and `training check` refuses a push that deletes a record without it.
68. **The order of a set's files is a number in their names, and names under sets/ are lower case with dashes,** at your request, in place of names chosen so that they happen to sort right. Mine: the rule holds for every set that is not filed by rating, the endings included, which had it already; a collection is named on screen without its number; and a theme keeps the name Lichess gives it in the config and in the records, with only its folder written in lower case.
69. **Calculation makes you play only what was wrong or left out, and takes every good first move,** at your request. Mine: a line that fails is put right on the board where it failed, with a wrong try only going back, since the miss is already counted; a wrong first move is answered by the set's solution; and in win material another first move than the puzzle's is right when the engine still sees the advantage after it, which costs one more engine call.
70. **A block's count ends at the number of positions the day has,** at your request, and not at a limit it cannot reach. Mine: the number shown changes and the routine's 15 new mates a day do not; it is worked out from what the device holds, without fetching, and the backlog guard still weighs the reviews due against the block's limit.
71. **Hint has three steps in every drill: the piece, the move as an arrow, the move itself,** at your request; it starts over at each new position. This takes the place of the second step of decision 65, which marked the square. In Calculation the first hint also ends the writing: what follows is solved on the board.
72. **A solved position stays on screen until Next is tapped,** at your request, in Mate in 1 and Calculation. This takes the place of the part of decision 65 on Mate in 1. Mine: Tactics and the mixed test do the same, since they are the same screen; a position whose solution was played after a miss waits for Next too; and the block's clock stands still while a solved position stays, so that looking at it is not counted.
73. **One beep for a position solved, two for a drill complete, three for the routine complete,** at your request, each with a vibration. Mine: Knight routes and the Vision drills have no beep for each answer, since they go on by themselves every second or two; and where two signals fall together only the longer one is heard.
74. **A hint in Calculation leads to Found and not to Missed,** at your request: after it the solution can only be found on the board, and the position has its result once it was. Mine: the record marks such a result with the note "hint"; a wrong try after a hint only goes back; and the time of the block does not cut the position off, as in every block, so only leaving it unsolved keeps it from counting. A position found on the board is listed on Misses, also at your request, since the exercise was failed all the same.
75. **The lines of Calculation are written as a list of numbered moves,** at your request for a better editor, with your arrows green and the opponent's blue. Mine: the list has no word of explanation, only the names of what is missing ("your move", "reply", "any other"); a refused move is told in the row of the buttons; and an answer to any other reply is written with its piece, which the figurines need, instead of its two squares.
76. **Endings have no Skip,** at your request, and the routine no longer speaks of it: no other drill has one, and Hint is the way on. Mine: it stays where the tablebase cannot be asked, so that a lost connection does not hold up the session.
77. **A position has no time limit, not even an advised one,** at your request: the reminder to commit after about 5 minutes in Calculation is gone from the app, the routine and the config. It read like a limit that had run out, and a line cut short says nothing about whether it could have been calculated.
78. **A running drill does not say that it is not recorded,** at your request, neither in Practice nor in a repeat: you chose it yourself, and knowing it changes nothing while you play. It is said before that: on the Practice page and beside Repeat.
79. **A Practice drill waits for Start like a drill of the routine,** at your request: the options end in Continue, and the board is seen before the clock runs. Mine: a position opened from Misses still comes up at once, since it has no options and no limit.
80. **The record can be reset from the app,** at your request, at the bottom of the Progress page and behind a typed confirmation. Mine: the word to type; the game ratings stay, since no training made them; and answers another device had not sent by then are dropped with the rest. At your request a session open on another device stops when that device learns of the reset.
81. **Rebuilding the checkpoint is no longer in Settings,** at your request: it is a repair, not a setting. The Routine page offers it when the store has a record and no checkpoint, and only then. After a correction by hand, which is made on the PC, `training rebuild` does it there.
