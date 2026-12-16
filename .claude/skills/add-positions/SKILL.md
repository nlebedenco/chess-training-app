---
name: add-positions
description: Add a PGN collection of positions to the chess training data repo with the `training` command. Use whenever the user hands over one or more .pgn files (mates, endings, tactics, own games, openings, benchmark) and wants them in the training data, the sets or the data store, even if they only say "update the training data" or "add these".
---

# Adding positions to the data repo

The position sets live in the data repo, a private repo separate from this one.
The `training` command of this repo is the only thing that writes them: it
checks every record, stamps the Ids and keeps the files in the agreed format.

Running this skill is the user's instruction to work in the data repo and to
read the files they named, wherever those are. The rule to stay inside the
project folder still holds for everything else.

## Where things are

- **The data repo:** the folder attached to the session beside this one, or the
  one the user names. If there is none, ask for its path. Never guess one.
- **The format:** the data repo's `README.md` ("The format of a record", "What
  each set expects") is the reference. Read it instead of working from memory;
  the tags the format knows are in `src/core/pgn/tags.ts`.
- **The command:** `training help` lists the options.

## The environment

Node.js is never installed on the machine. It lives in this repo's `.venv`.
Shell state does not carry from one call to the next, so set the path in the
same call as the command:

```bash
export PATH="<app repo>/.venv/Scripts:<app repo>/.venv/bin:<app repo>/bin:$PATH"
cd <data repo> && training check
```

If `.venv` does not exist yet, `. <app repo>/scripts/env.sh` creates it (it
takes a while, and needs only Python 3).

## Steps

Before anything else, bring the data repo's clone up to date
(`git pull --ff-only`): the app commits to it from every device, and a clone
that is behind cannot be pushed.

1. **Look at each file before touching anything.** Count its records and list
   its tag names (`grep -o '^\[[A-Za-z]* ' file.pgn | sort | uniq -c`). Large
   files need no full read. Compare the tag names with the format.

2. **Convert outside the codebase, and only what the format refuses.** `add`
   is all or nothing and rejects any tag it does not know. When a file has such
   tags, write a cleaned copy in the scratchpad and add the copy.
   - The user's file is only read, never changed.
   - No converter goes into this repo: a conversion that runs once does not
     belong in the project.
   - Keep the order of the records. The order in the file is the order the
     drill serves them in, so a tag that only numbers the records can go.
   - Remove nothing else. Standard PGN tags are valid even when they hold only
     `?`. Tell the user what was dropped, an Id of another system in particular.

3. **Choose the set path** under `sets/`:

   | The file holds | Path |
   | --- | --- |
   | Mates in 1, 2 or 3 | `mates-in-1/<n>-<collection>.pgn`, `mates-in-2/…`, `mates-in-3/…`, numbered by the order the files are used in |
   | An elementary ending | `endings/<n>-<name>.pgn`, numbered by its place in `endings.order` of the data repo's `config/routine.yaml` |
   | A pawn ending | `endings/pawn/<n>-<name>.pgn`, numbered by `endings.pawn.order` |
   | Tactics, win material, benchmark | The folder (`tactics/fork`, `tactics/discovered-attack`, `win-material`, `benchmark`): each record goes to the file of its rating. A theme's folder is its Lichess name in lower case with dashes |
   | Own games | `own-games/<n>-<year>.pgn` |
   | Opening lines | `openings/<n>-<name>.pgn` |

   Every name is in lower case: letters, digits, and a dash between words. A file of a set that is not filed by rating begins with a number and a dash, and the files of a folder are used by that number, the smallest first.

   The collection's name is the user's: take it from what they called it. When
   the set file exists already, look at it first. `add` appends, and the same
   position twice is two entries, so adding a collection a second time doubles it.

4. **Add, one file at a time.**

   ```bash
   training add mates-in-2/1-polgar.pgn /path/to/cleaned.pgn
   ```

   Mates are verified by solving them, so a file of a few thousand takes
   minutes: give the call a long timeout. If `add` refuses, it says which
   record and why, and nothing was added. Report that to the user. A position
   or a solution is theirs to correct; do not repair one to get the file in.

5. **Run `training check`** in the data repo and report its last line: the
   positions, the set files, the errors and the notes. Notes are not errors.

6. **Stop before committing.** Say what was added and that the app sees
   nothing until the data repo is pushed. Commit and push only on the user's
   word, with a message that says what was added and how many. The push starts
   the data repo's own check on GitHub; say so if its result could not be read.
