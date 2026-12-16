// The `training` command: looks after a clone of the data repo.
// Run through bin/training, which the env scripts put on the path.

import { parseArgs } from 'node:util';
import { runAdd } from './add.ts';
import { runCheck } from './check.ts';
import { DataRepo } from './dataRepo.ts';
import { runFix } from './fix.ts';
import { runImportFromDatabase } from './import.ts';
import { runRebuild } from './rebuild.ts';

const USAGE = `training: looks after the data repo of the chess training app.

  training check [--base <commit>]
      Report every problem in the config and the sets. Changes nothing.
      Ids and FENs are compared with <commit>; by default with the last push.

  training add <set> <file.pgn> [--after <n|Id> | --before <n|Id>] [--rating <n>]
      Check the records of <file.pgn> and, if all pass, stamp their Ids and
      write them into the set file <set>, a path under sets/ such as
      mates-in-2/polgar.pgn. For tactics, win-material and benchmark, name the
      folder (tactics/fork) and each record goes to the file of its rating.
      --after and --before name a record of the set file by its number or Id.
      --rating gives tactics positions without a Rating your estimate.

  training fix
      Tidy set files edited by hand: stamp missing Ids, order the tags, add
      SetUp "1", move records whose Rating left their file's range. A record
      that is gone since the last push is noted in log/removed.csv, so that
      its position leaves the schedule.

  training import <set> --rating <low>-<high> --count <n> [--theme <a,b>]
                  [--any-theme <a,b>] [--not-theme <a,b>] [--min-popularity <n>]
                  [--out <file.pgn>] [--refresh]
      Take puzzles from the Lichess puzzle database and add them to a rated
      set: tactics/<theme>, win-material or benchmark. A puzzle must have the
      folder's theme and every theme of --theme, at least one of --any-theme
      and none of --not-theme. Puzzles already in the set are skipped. The
      database is downloaded once (about 310 MB) into .cache/ in the app repo;
      --refresh fetches the current one. --out writes the batch to a file
      for you to look over, and adds nothing.

  training rebuild
      Replay the whole record under log/ and rewrite the checkpoint under
      state/. Needed after a record line was corrected by hand; training check
      says when the checkpoint and the record disagree.

  Every command works on the data repo it is run in, or on the one named
  with --data <folder>.`;

/** Commands of the plan that are built in later stages. */
const LATER = ['tune', 'upgrade'];

function main(argv: string[]): number | Promise<number> {
  const out = (line: string) => console.log(line);
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        data: { type: 'string' },
        base: { type: 'string' },
        after: { type: 'string' },
        before: { type: 'string' },
        rating: { type: 'string' },
        theme: { type: 'string' },
        'any-theme': { type: 'string' },
        'not-theme': { type: 'string' },
        count: { type: 'string' },
        'min-popularity': { type: 'string' },
        out: { type: 'string' },
        refresh: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    out(`training: ${(error as Error).message}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;

  if (values.help || command === undefined || command === 'help') {
    out(USAGE);
    return command === undefined && !values.help ? 2 : 0;
  }
  if (LATER.includes(command)) {
    out(`training: ${command} is not built yet.`);
    return 2;
  }
  if (!['check', 'add', 'fix', 'rebuild', 'import'].includes(command)) {
    out(`training: unknown command ${command}. Try: training help`);
    return 2;
  }

  const repo = DataRepo.find(values.data ?? process.cwd());
  if (!repo) {
    out(
      `training: ${values.data ?? 'this folder'} is not a data repo: there is no config/profile.yaml in it or above it.\n` +
        'Go to your clone of the data repo, or name it with --data <folder>.',
    );
    return 2;
  }

  switch (command) {
    case 'check':
      if (rest.length > 0) break;
      return runCheck(repo, { base: values.base }, out);
    case 'fix':
      if (rest.length > 0) break;
      return runFix(repo, out);
    case 'rebuild':
      if (rest.length > 0) break;
      return runRebuild(repo, out);
    case 'import':
      if (rest.length !== 1) break;
      return runImportFromDatabase(
        repo,
        {
          target: rest[0]!,
          theme: values.theme,
          anyTheme: values['any-theme'],
          notTheme: values['not-theme'],
          rating: values.rating,
          count: values.count,
          minPopularity: values['min-popularity'],
          out: values.out,
          refresh: values.refresh,
        },
        out,
      );
    case 'add':
      if (rest.length !== 2) break;
      return runAdd(repo, { target: rest[0]!, input: rest[1]!, after: values.after, before: values.before, rating: values.rating }, out);
  }
  out(`training: wrong arguments for ${command}. Try: training help`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
