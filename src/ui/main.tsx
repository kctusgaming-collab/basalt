import '@fontsource-variable/archivo/standard.css'
import '@fontsource-variable/figtree/index.css'
import '@fontsource-variable/instrument-sans/index.css'
import '@fontsource-variable/unbounded/index.css'
import './style.css'
import './looks.css'
import './motion.css'
import { createRoot } from 'react-dom/client'
import { lang } from '../shared/i18n'
import { App } from './App'
document.documentElement.lang = lang
createRoot(document.getElementById('root')!).render(<App />)
