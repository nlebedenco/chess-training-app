// Reads a record's move text into a tree of moves. Stricter than PGN readers
// usually are: text that is not a move, a comment, a variation or a result is
// reported, since a mistyped move must not pass silently.

export interface MoveNode {
  /** The move as written, without `!` and `?` marks. */
  san: string;
  /** Lines in parentheses that start in place of this move. */
  variations: MoveNode[][];
  /** Comments in braces written after this move. */
  comments: string[];
}

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export interface Movetext {
  moves: MoveNode[];
  /** Comments in front of the first move. */
  comments: string[];
  result: GameResult | undefined;
}

const SAN = String.raw`(?:[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[NBRQ])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?`;
const TOKEN = new RegExp(
  [
    String.raw`\s+`,
    String.raw`\{([^}]*)\}`, // 1: comment
    String.raw`;([^\n]*)`, // 2: comment to the end of the line
    String.raw`(\()`, // 3
    String.raw`(\))`, // 4
    String.raw`\$\d+`,
    String.raw`(1-0|0-1|1\/2-1\/2|\*)(?=[\s(){};]|$)`, // 5: result
    String.raw`\d+\.(?:\s*\.)*`, // move number
    String.raw`(${SAN})[!?]{0,2}(?=[\s(){};$]|$)`, // 6: move
    String.raw`([^\s(){}]+)`, // 7: anything else
  ].join('|'),
  'y',
);

export function parseMovetext(text: string): { movetext: Movetext; problems: string[] } {
  const movetext: Movetext = { moves: [], comments: [], result: undefined };
  const problems: string[] = [];

  // One frame per open line: the main line, then each variation inside it.
  const frames: { line: MoveNode[]; owner: MoveNode | undefined }[] = [{ line: movetext.moves, owner: undefined }];
  let afterResult = false;

  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) {
      problems.push(text[at] === '{' ? 'a comment is opened with { and never closed' : `cannot read: ${text.slice(at, at + 20)}`);
      break;
    }
    const [whole, braces, toLineEnd, opens, closes, result, san, other] = match;
    const frame = frames.at(-1)!;
    const comment = braces ?? toLineEnd;

    if (whole.trim() === '') continue;
    if (afterResult) {
      problems.push(`text after the result: ${whole.trim().slice(0, 20)}`);
      break;
    }
    if (comment !== undefined) {
      const target = frame.line.at(-1) ?? frame.owner;
      (target ? target.comments : movetext.comments).push(comment.replace(/\s+/g, ' ').trim());
    } else if (opens) {
      const previous = frame.line.at(-1);
      if (!previous) {
        problems.push('a variation opens before any move');
        break;
      }
      const line: MoveNode[] = [];
      previous.variations.push(line);
      frames.push({ line, owner: previous });
    } else if (closes) {
      if (frames.length === 1) {
        problems.push('a ) closes no variation');
        break;
      }
      if (frame.line.length === 0) problems.push('a variation has no moves');
      frames.pop();
    } else if (result) {
      if (frames.length > 1) {
        problems.push('the result is inside a variation');
        break;
      }
      movetext.result = result as GameResult;
      afterResult = true;
    } else if (san) {
      frame.line.push({ san: san.replace(/0/g, 'O'), variations: [], comments: [] });
    } else if (other) {
      problems.push(`not a move: ${other}`);
    }
  }

  if (problems.length === 0) {
    if (frames.length > 1) problems.push('a variation is opened with ( and never closed');
    else if (!afterResult) problems.push('the move text does not end with a result (1-0, 0-1, 1/2-1/2 or *)');
  }
  return { movetext, problems };
}
