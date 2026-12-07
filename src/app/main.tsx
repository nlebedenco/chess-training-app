import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.brown.css';
import './styles.css';
import './board.css';
import { App } from './App.tsx';
import { StoreProvider } from './store/StoreContext.tsx';
import { TrainingProvider } from './TrainingContext.tsx';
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

// No session can be open yet at this point of the build-up; the session will say so itself.
watchForUpdates(() => false);
