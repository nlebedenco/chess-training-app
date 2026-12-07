// The Lichess endgame tablebase: for a position with few pieces it knows the
// result with perfect play and how far the mate is. The Endings drill asks it
// for the verdict on each of your moves and for the reply that resists longest.

/** One legal move and what the position after it is worth to the side that then moves. */
export interface TableMove {
  uci: string;
  san: string;
  category: string;
  /** Half-moves to mate from the position after the move, when known. Negative when the side then to move is mated. */
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
}

/** What a position is worth to the side to move. */
export interface TableAnswer {
  category: string;
  /** Half-moves to mate, when known. Positive when the side to move mates. */
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
  /** Every legal move, the best for the side to move first. */
  moves: TableMove[];
}

export class TablebaseError extends Error {}

export interface Tablebase {
  probe(fen: string): Promise<TableAnswer>;
  /** A line of best play from this position, as moves in UCI notation. */
  mainline(fen: string): Promise<string[]>;
}

export const TABLEBASE_URL = 'https://tablebase.lichess.ovh/standard';

export function lichessTablebase(request: typeof fetch = (input, init) => fetch(input, init)): Tablebase {
  const ask = async (path: string, fen: string): Promise<Record<string, unknown>> => {
    let response: Response;
    try {
      response = await request(`${TABLEBASE_URL}${path}?fen=${encodeURIComponent(fen).replaceAll('%2F', '/')}`);
    } catch {
      throw new TablebaseError('The tablebase cannot be reached: there is no connection.');
    }
    if (response.status === 429) throw new TablebaseError('The tablebase asks for a pause: too many requests.');
    if (!response.ok) throw new TablebaseError(`The tablebase answered with an error (${response.status}).`);
    return (await response.json()) as Record<string, unknown>;
  };
  const move = (raw: Record<string, unknown>): TableMove => ({
    uci: String(raw.uci),
    san: String(raw.san),
    category: String(raw.category),
    dtm: typeof raw.dtm === 'number' ? raw.dtm : null,
    checkmate: raw.checkmate === true,
    stalemate: raw.stalemate === true,
  });
  return {
    async probe(fen) {
      const raw = await ask('', fen);
      return {
        category: String(raw.category),
        dtm: typeof raw.dtm === 'number' ? raw.dtm : null,
        checkmate: raw.checkmate === true,
        stalemate: raw.stalemate === true,
        moves: Array.isArray(raw.moves) ? raw.moves.map((item) => move(item as Record<string, unknown>)) : [],
      };
    },
    async mainline(fen) {
      const raw = await ask('/mainline', fen);
      return Array.isArray(raw.mainline) ? raw.mainline.map((item) => String((item as Record<string, unknown>).uci)) : [];
    },
  };
}
