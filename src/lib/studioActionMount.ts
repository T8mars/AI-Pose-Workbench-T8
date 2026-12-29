import { createContext } from 'react'

// Keep the footer outside the scrolling pane without a document lookup or
// a layout effect. During route or language changes the old portal unmounts.
export const StudioActionMount = createContext<HTMLDivElement | null>(null)
