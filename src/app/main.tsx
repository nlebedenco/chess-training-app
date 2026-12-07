import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import './styles.css';
import './board.css';
import { App } from './App.tsx';
import { StoreProvider } from './store/StoreContext.tsx';
import { TrainingProvider } from './TrainingContext.tsx';
import { sessionIsOpen } from './session/sitting.ts';
import { watchForUpdates } from './update.ts';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <TrainingProvider>
        <App />
      </TrainingProvider>
    </StoreProvider>
  </StrictMode>,
);

// The app never switches version in the middle of a session.
watchForUpdates(sessionIsOpen);
