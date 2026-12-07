import { BrowserRouter } from 'react-router-dom';
import { AuthGate } from './AuthGate.js';

export function App() {
  return (
    <BrowserRouter>
      <AuthGate />
    </BrowserRouter>
  );
}
