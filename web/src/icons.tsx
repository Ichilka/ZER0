const Svg = ({ size = 18, w = 2, children }: { size?: number; w?: number; children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
export const Lock = () => <Svg size={13}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Svg>
export const Grip = () => <Svg size={14}><path d="M4 7h16M4 12h16M4 17h16" /></Svg>
export const Updown = () => <Svg size={14}><path d="M7 15l5 5 5-5M7 9l5-5 5 5" /></Svg>
export const Help = () => <Svg size={17}><circle cx="12" cy="12" r="10" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></Svg>
export const Out = () => <Svg size={17}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></Svg>
export const Gear = () => <Svg size={17}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></Svg>
export const Layout = () => <Svg size={16}><rect x="3" y="3" width="7" height="18" rx="1.5" /><rect x="14" y="3" width="7" height="8" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></Svg>
export const Bubble = () => <Svg><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></Svg>
export const Mic = () => <Svg><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></Svg>
export const Send = () => <Svg w={2.2}><path d="M12 19V5M5 12l7-7 7 7" /></Svg>
export const Nodes = () => <Svg size={22} w={1.8}><circle cx="6" cy="7" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="17" r="3" /><path d="M8 8l3 7M16 8l-3 7M8.5 7h7" /></Svg>
export const Talk = () => <Svg size={22} w={1.8}><path d="M4 5h16v11H9l-5 4z" /></Svg>
export const Person = () => <Svg size={22} w={1.8}><circle cx="12" cy="8" r="4" /><path d="M4 20a8 8 0 0 1 16 0" /></Svg>
export const Lines = () => <Svg size={22} w={1.8}><path d="M4 7h16M4 12h16M4 17h16" /></Svg>
export const Stop = () => <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" /></svg>
export const NoWifi = () => <Svg size={16}><path d="M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5M5 12.5a10 10 0 0 1 3-1.9M19 12.5a10 10 0 0 0-2.6-1.7M8.5 16.1a5 5 0 0 1 7 0M12 20h.01M3 3l18 18" /></Svg>
export const Copy = () => <Svg size={14}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></Svg>
export const Speaker = () => <Svg size={14}><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" /></Svg>
export const Quote = () => <Svg size={14}><path d="M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2" /></Svg>
export const Check = () => <Svg size={14}><path d="M5 12l5 5L20 7" /></Svg>
