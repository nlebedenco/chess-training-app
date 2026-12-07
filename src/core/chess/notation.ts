// Figurine notation: a piece is written as its symbol where normal notation
// has its English initial. Only what is shown changes; the record, the set
// files and everything read back from them keep the letters.

/** The symbols, each followed by the mark that keeps a device from drawing it as a colored picture. */
const FIGURINES: Record<string, string> = { K: '♚︎', Q: '♛︎', R: '♜︎', B: '♝︎', N: '♞︎' };

// A piece's initial at the start of a move or of a piece on its square: Nf3, Nbd2, R1e2, Qxh7, Kg1.
const PIECE = /(?<![A-Za-z])([KQRBN])(?=[a-h]?[1-8]?x?[a-h][1-8])/g;
// The piece a pawn becomes: e8=Q.
const PROMOTION = /(?<=[a-h][18]=)([QRBN])/g;

/** The same text with every piece initial of a move replaced by the piece's symbol. Castling and pawn moves stay as they are. */
export function withFigurines(text: string): string {
  return text.replace(PIECE, (letter: string) => FIGURINES[letter]!).replace(PROMOTION, (letter: string) => FIGURINES[letter]!);
}
