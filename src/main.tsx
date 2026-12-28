import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { startSync } from './store/sync.js';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');

startSync();

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
