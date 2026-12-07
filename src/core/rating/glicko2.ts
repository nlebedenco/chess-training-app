// The Glicko-2 rating method, as Lichess uses it for puzzles: every puzzle is
// one game against the puzzle's rating, and the rating is brought up to date
// after each one. The method's own constants are those Lichess uses.

/** A rating with its uncertainty and how much it has been swinging. */
export interface Rated {
  rating: number;
  /** The rating deviation: the smaller, the surer the rating. */
  deviation: number;
  volatility: number;
  /** Games counted so far. */
  games: number;
}

/** How fast the volatility may change. */
const TAU = 0.75;
/** The volatility a new rating starts with. */
export const START_VOLATILITY = 0.09;
/** No rating is ever taken as surer than this. */
const MIN_DEVIATION = 45;
const SCALE = 173.7178;
const BASE = 1500;

const g = (phi: number): number => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));

export const newRated = (rating: number, deviation: number): Rated => ({ rating, deviation, volatility: START_VOLATILITY, games: 0 });

/** The share of games a player of this rating is expected to win against that opponent. */
export function expected(rating: number, opponent: { rating: number; deviation: number }): number {
  return 1 / (1 + Math.exp((-g(opponent.deviation / SCALE) * (rating - opponent.rating)) / SCALE));
}

/** The rating after one game: `score` is 1 for a win and 0 for a loss. */
export function afterGame(player: Rated, opponent: { rating: number; deviation: number }, score: number): Rated {
  const mu = (player.rating - BASE) / SCALE;
  const phi = player.deviation / SCALE;
  const muJ = (opponent.rating - BASE) / SCALE;
  const gJ = g(opponent.deviation / SCALE);
  const e = 1 / (1 + Math.exp(-gJ * (mu - muJ)));
  const v = 1 / (gJ * gJ * e * (1 - e));
  const delta = v * gJ * (score - e);

  // The new volatility, by the method's iteration.
  const a = Math.log(player.volatility * player.volatility);
  const f = (x: number): number => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let low = a;
  let high: number;
  if (delta * delta > phi * phi + v) high = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k += 1;
    high = a - k * TAU;
  }
  let fLow = f(low);
  let fHigh = f(high);
  for (let round = 0; round < 100 && Math.abs(high - low) > 1e-6; round++) {
    const next = low + ((low - high) * fLow) / (fHigh - fLow);
    const fNext = f(next);
    if (fNext * fHigh <= 0) {
      low = high;
      fLow = fHigh;
    } else fLow /= 2;
    high = next;
    fHigh = fNext;
  }
  const volatility = Math.exp(low / 2);

  const phiStar = Math.sqrt(phi * phi + volatility * volatility);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * gJ * (score - e);
  const round2 = (value: number): number => Math.round(value * 100) / 100;
  return {
    rating: round2(muNew * SCALE + BASE),
    deviation: round2(Math.max(MIN_DEVIATION, phiNew * SCALE)),
    volatility: Math.round(volatility * 1e6) / 1e6,
    games: player.games + 1,
  };
}
