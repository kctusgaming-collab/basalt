import '@fontsource-variable/archivo/standard.css'
import './style.css'
import { createRoot } from 'react-dom/client'
import { lang } from '../shared/i18n'
import { App } from './App'
document.documentElement.lang = lang
createRoot(document.getElementById('root')!).render(<App />)
