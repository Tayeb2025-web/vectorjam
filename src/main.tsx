import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/space-grotesk'
import App from './App'
import './style.css'
import './library.css'
import './cloud/cloud.css'

createRoot(document.getElementById('root')!).render(<App />)
