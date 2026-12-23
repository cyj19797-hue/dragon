import { createRoot } from 'react-dom/client'
import type { Ieoon } from '../preload'
import App from './App'
import { connect } from './bridge'
import './style.css'

declare global {
  interface Window { ieoon?: Ieoon }
}

const { api, missing } = connect(window.ieoon, new URLSearchParams(location.search).get('scene'))
createRoot(document.getElementById('root')!).render(<App api={api} missing={missing} />)
