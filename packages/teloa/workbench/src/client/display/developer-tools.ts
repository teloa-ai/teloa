import { createContext } from 'react'

// Until the owner's saved display settings arrive, show only the ordinary interface.
export const DeveloperToolsContext = createContext(false)
