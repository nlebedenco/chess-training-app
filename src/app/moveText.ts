// How moves are written on this device: with the pieces' English initials, or
// with their symbols when the setting asks for it.

import { withFigurines } from '../core/chess/notation.ts';
import { useStore } from './store/StoreContext.tsx';

const asWritten = (text: string): string => text;

/** Gives the function that writes a move, a line or a list of pieces the way the device's settings ask. */
export function useMoveText(): (text: string) => string {
  const { settings } = useStore();
  return settings.figurines ? withFigurines : asWritten;
}
