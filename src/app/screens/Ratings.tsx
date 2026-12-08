// The game ratings: entries of a date and a rating, added, changed and removed
// here. Saved to log/ratings.csv in the data store, so that every device
// shares them.

import { useEffect, useState } from 'react';
import { readRatings } from '../../core/progress/progress.ts';
import type { GameRating } from '../../core/progress/progress.ts';
import { addRating, changeRating, ratingProblem, removeRating } from '../../core/progress/ratings.ts';
import type { RatingEntry } from '../../core/progress/ratings.ts';
import { RATINGS_PATH } from '../../core/record/files.ts';
import type { Training } from '../../core/training/training.ts';
import { SyncStatus } from '../SyncStatus.tsx';
import { Throbber } from '../Throbber.tsx';

/** What is typed for one entry. */
interface Typed {
  date: string;
  rating: string;
}

const entryOf = (typed: Typed): RatingEntry => ({ date: typed.date, rating: Number(typed.rating.trim()) });

function Fields({ typed, name, onChange }: { typed: Typed; name: string; onChange: (typed: Typed) => void }) {
  return (
    <>
      <input type="date" aria-label={`${name}, date`} value={typed.date} onChange={(event) => onChange({ ...typed, date: event.target.value })} />
      <input
        type="number"
        min="1"
        step="1"
        inputMode="numeric"
        placeholder="Rating"
        aria-label={`${name}, rating`}
        value={typed.rating}
        onChange={(event) => onChange({ ...typed, rating: event.target.value })}
      />
    </>
  );
}

export function Ratings({ training, onClose }: { training: Training; onClose: () => void }) {
  const { store, revision } = training;
  const today = training.today();
  /** The file as it was last read: undefined until then, null when there is none. */
  const [text, setText] = useState<string | null>();
  const [added, setAdded] = useState<Typed>({ date: today, rating: '' });
  /** The entry being changed, by its place in the list, and what is typed for it. */
  const [editing, setEditing] = useState<{ at: number; typed: Typed }>();
  const [removing, setRemoving] = useState<number>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let alive = true;
    void store.read(RATINGS_PATH).then((read) => alive && setText(read ?? null));
    return () => {
      alive = false;
    };
  }, [store, revision]);

  /** Writes the file as a change makes it, from the file as it is now. */
  const save = async (change: (before: string | undefined) => string, message: string) => {
    const before = await store.read(RATINGS_PATH);
    const next = change(before);
    if (next !== before) {
      await store.writeFile(RATINGS_PATH, next, message, before ?? '');
      void store.push();
    }
    setText(next);
    setEditing(undefined);
    setRemoving(undefined);
    setProblem(undefined);
  };

  const add = () => {
    const found = ratingProblem(added.date, added.rating);
    if (found) return setProblem(found);
    const entry = entryOf(added);
    setAdded({ date: today, rating: '' });
    void save((before) => addRating(before, entry), `Game rating added: ${entry.rating} on ${entry.date}`);
  };

  const change = (was: GameRating, typed: Typed) => {
    const found = ratingProblem(typed.date, typed.rating);
    if (found) return setProblem(found);
    const entry = entryOf(typed);
    void save((before) => changeRating(before, was, entry), `Game rating changed: ${entry.rating} on ${entry.date}`);
  };

  const remove = (was: GameRating) => void save((before) => removeRating(before, was), `Game rating removed: ${was.rating} on ${was.date}`);

  const read = text === undefined ? undefined : readRatings(text ?? undefined);
  const entries = read ? [...read.ratings].reverse() : [];

  return (
    <div className="page">
      <header className="page-head">
        <h1>Game rating</h1>
        <SyncStatus />
      </header>
      {!read ? (
        <Throbber label="Reading the ratings" />
      ) : (
        <section className="panel">
          <ul className="ratings">
            <li>
              <Fields typed={added} name="New entry" onChange={(typed) => (setAdded(typed), setProblem(undefined))} />
              <button type="button" className="rating-add" aria-label="Add" title="Add" onClick={add}>
                +
              </button>
            </li>
            {entries.map((entry, at) =>
              editing?.at === at ? (
                <li key={at}>
                  <Fields typed={editing.typed} name="Entry" onChange={(typed) => (setEditing({ at, typed }), setProblem(undefined))} />
                  <button type="button" onClick={() => change(entry, editing.typed)}>
                    Save
                  </button>
                  <button type="button" className="quiet" onClick={() => (setEditing(undefined), setProblem(undefined))}>
                    Cancel
                  </button>
                </li>
              ) : (
                <li key={at}>
                  <span className="digits rating-date">{entry.date}</span>
                  <span className="digits rating-figure">
                    {entry.rating}
                    {entry.note ? <span className="muted"> · {entry.note}</span> : null}
                  </span>
                  {removing === at ? (
                    <span className="rating-actions">
                      <button type="button" className="danger" onClick={() => remove(entry)}>
                        Remove
                      </button>
                      <button type="button" className="quiet" onClick={() => setRemoving(undefined)}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <span className="rating-actions">
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => (setEditing({ at, typed: { date: entry.date, rating: String(entry.rating) } }), setRemoving(undefined), setProblem(undefined))}
                      >
                        Edit
                      </button>
                      <button type="button" className="quiet" onClick={() => (setRemoving(at), setEditing(undefined), setProblem(undefined))}>
                        Remove
                      </button>
                    </span>
                  )}
                </li>
              ),
            )}
          </ul>
          {problem && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
          {read.problems.length > 0 && (
            <p className="problem small">
              {RATINGS_PATH}: {read.problems.join('; ')}
            </p>
          )}
        </section>
      )}
      <div className="actions">
        <button type="button" className="quiet" onClick={onClose}>
          Back to Progress
        </button>
      </div>
    </div>
  );
}
