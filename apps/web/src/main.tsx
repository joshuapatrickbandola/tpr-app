import '@fontsource/aileron/300.css';
import '@fontsource/aileron/400.css';
import '@fontsource/aileron/600.css';
import { createRoot } from 'react-dom/client';
import { SignIn } from './SignIn';
import './style.css';

createRoot(document.getElementById('root')!).render(<SignIn />);
