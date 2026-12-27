import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { language } from './messages'
import './ui/tokens.css'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
document.documentElement.lang = language
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
