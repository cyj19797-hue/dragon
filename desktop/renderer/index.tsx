import { createRoot } from 'react-dom/client'
import type { Ieoon } from '../preload'
import App from './App'
import { connect } from './bridge'
import { applySavedTheme } from './Theme'
import './style.css'

declare global {
  interface Window { ieoon?: Ieoon }
}

const { api, missing, activity } = connect(window.ieoon, new URLSearchParams(location.search).get('scene'))
// Electron에서는 창 전체가 패널인 위젯으로, 브라우저에서는 배경 위의 패널로 보여 준다.
const widget = !!window.ieoon
if (widget) document.documentElement.classList.add('widget')
applySavedTheme()
createRoot(document.getElementById('root')!).render(<App api={api} missing={missing} widget={widget} source={activity} />)
