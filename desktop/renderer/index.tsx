import { createRoot } from 'react-dom/client'
import type { Ieoon } from '../preload'
import App from './App'
import './style.css'

declare global {
  interface Window { ieoon: Ieoon }
}

createRoot(document.getElementById('root')!).render(<App />)
