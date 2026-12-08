---
name: sync-data-config
description: Bring the chess training data repo's config in step with the app after the app changed what a config file must contain. Use whenever a change in this repo renames, adds, removes or reshapes a key of routine.yaml, blocks.yaml, profile.yaml or scheduler.yaml, when the user says to update the data repo's config or the app version it is checked with, or when `training check` or the app reports config errors in the data store after an app change.
---

# Bringing the data repo's config in step with the app

The app holds no number of the routine: every value comes from the four files
under `config/` of the data repo, and a missing or misspelled key is an error,
never a silent default (`src/core/config/schema.ts`). So when the app changes
what a config file must contain, the data repo has to change with it, and the
version of the `training` command that checks the data repo has to be the one
that reads the new shape.

Running this skill is the user's instruction to work in the data repo. The
rule to stay inside the project folder still holds for everything else.

## Where things are

- **The data repo:** the folder attached to the session beside this one, or the
  one the user names. If there is none, ask for its path.
- **The pin:** `APP_VERSION` in the data repo's `.github/workflows/check.yml`.
  The check on GitHub runs the `training` command of this repo at that commit.
- **The made-up store:** `sample-data/config/` in this repo. It shows the shape
  the app reads now. Its values are made up for the tests.

## The environment

Node.js lives in this repo's `.venv`, never on the machine. Shell state does
not carry from one call to the next, so set the path in the same call:

```bash
export PATH="<app repo>/.venv/Scripts:<app repo>/.venv/bin:<app repo>/bin:$PATH"
cd <data repo> && training check
```

## Steps

1. **Finish the app's side first.** The schema, `sample-data/config/`, the
   tests and the documents change together, and the tests pass.

2. **The app commit must be on GitHub before the data repo is pushed.** The
   check on GitHub fetches the pinned commit from there, so a pin to a commit
   that was never pushed fails. Commit and push the app only on the user's word.

3. **Bring the data repo's clone up to date** (`git pull --ff-only`). The app
   writes to it from every device, `config/blocks.yaml` included.

4. **Edit the config file to the new shape.** Compare it with the same file
   under `sample-data/config/` for the keys, and keep the user's own values.
   - A renamed key keeps its value.
   - A new key needs a value from the user or from the routine document
     (`doc/chess-training-routine.md`). Do not copy a made-up value from the
     sample store without saying so, and do not invent one.
   - Keep the file's comments and layout: it is edited by hand.

5. **Raise the pin** to the full hash of the pushed app commit that reads the
   new shape (`git rev-parse HEAD` in this repo, once it is pushed).

6. **Run `training check`** in the data repo. It must report no config error.

7. **Commit the config and the pin together,** and push, only on the user's
   word. One commit keeps the two in step: either alone fails the check.

## What to tell the user

- Between the app's push and the data repo's push, the published app reads a
  config it cannot accept and says so. Do the two pushes one after the other.
- The format number (`format` in `config/profile.yaml`, `DATA_FORMAT` in the
  schema) is not part of this. It changes only when an older app must refuse
  the store altogether. Leave it alone unless the user asks for that.
- The result of the check on GitHub, if it could not be read from here.
