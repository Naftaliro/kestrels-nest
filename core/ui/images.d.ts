// Pictures imported from the code become URLs (Vite)
declare module '*.png' { const url: string; export default url }
declare module '*.jpg' { const url: string; export default url }
