// Today's session as every screen shows it: the sittings from the session
// lines, and the positions done from the answers themselves. A session line
// has a count of its own, written when its sitting ends, but that can fall
// short: a sitting left open on another device has none yet. The drills count
// the answers too, so every screen shows the same number.

import { planOptions, runsOn } from '../drills/vision.ts';
import { sessionView } from '../session/session.ts';
import type { SessionView } from '../session/session.ts';
import type { Training } from './training.ts';

export function dayView(training: Training, day: string): SessionView {
  const config = training.config!;
  const options = planOptions(training.standing, config, day, runsOn(training.vision, day));
  return sessionView(config, day, training.sessionsOf(day), training.sessionOn(day), options, (block) => training.itemsOn(block, day));
}
