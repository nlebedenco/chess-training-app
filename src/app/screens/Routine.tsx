import { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { makeSquare, parseSquare } from 'chessops/util';
import type { Key } from '@lichess-org/chessground/types';
import { useState } from 'react';
import { Board } from '../Board.tsx';
import { useStore } from '../store/StoreContext.tsx';
import { SyncStatus } from '../SyncStatus.tsx';

interface Game {
  pos: Chess;
  moves: string[];
  lastMove: [Key, Key] | undefined;
}

const newGame = (): Game => ({ pos: Chess.default(), moves: [], lastMove: undefined });

/**
 * Routine will run the day's session. Until sessions exist it shows a board on
 * which both sides can be moved by the rules, which is what this version has.
 */
export function Routine() {
  const [game, setGame] = useState(newGame);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const { connection, state } = useStore();
  const { pos } = game;

  const play = (from: Key, to: Key) => {
    const move: NormalMove = { from: parseSquare(from)!, to: parseSquare(to)! };
    // A pawn that reaches the last rank becomes a queen; drills that need a choice will ask.
    if (pos.board.pawn.has(move.from) && (move.to < 8 || move.to >= 56)) move.promotion = 'queen';
    const next = pos.clone();
    const san = makeSanAndPlay(next, move);
    setGame({ pos: next, moves: [...game.moves, san], lastMove: [makeSquare(move.from), makeSquare(move.to)] });
  };

  const outcome = pos.isCheckmate() ? 'Checkmate' : pos.isStalemate() ? 'Stalemate' : pos.isInsufficientMaterial() ? 'Draw: not enough material' : undefined;
  const numbered = game.moves.map((san, index) => (index % 2 === 0 ? `${index / 2 + 1}. ${san}` : san)).join(' ');

  return (
    <div className="stage">
      <div className="stage-board">
        <Board
          fen={makeFen(pos.toSetup())}
          orientation={orientation}
          turn={pos.turn}
          dests={chessgroundDests(pos)}
          lastMove={game.lastMove}
          check={pos.isCheck()}
          onMove={play}
        />
      </div>
      <aside className="stage-panel">
        <section className="panel">
          <header className="page-head">
            <h1>Routine</h1>
            <SyncStatus />
          </header>
          <p className="muted">
            Connected to {connection?.repository} as {connection?.label}
            {state?.config ? '' : '; its config has errors, listed on the Sets screen'}. This version reads the data store and shows its sets; sessions come
            with the drills.
          </p>
        </section>
        <section className="panel">
          <h2>Board</h2>
          <p className="prompt">{outcome ?? `${pos.turn === 'white' ? 'White' : 'Black'} to move`}</p>
          <p className="moves">{numbered || 'Move a piece to try the board.'}</p>
          <div className="actions">
            <button type="button" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')}>
              Flip board
            </button>
            <button type="button" onClick={() => setGame(newGame())} disabled={game.moves.length === 0}>
              Start again
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
