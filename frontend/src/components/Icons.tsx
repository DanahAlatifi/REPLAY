type P = { size?: number };
const base = (size = 18) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true,
});

export const IconOverview = ({ size }: P) => (
  <svg {...base(size)}><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></svg>
);
export const IconScenarios = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 6h16M4 12h10M4 18h6" /><path d="m16 15 5 3-5 3z" /></svg>
);
export const IconHistory = ({ size }: P) => (
  <svg {...base(size)}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>
);
export const IconPlay = ({ size }: P) => (
  <svg {...base(size)}><path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" /></svg>
);
export const IconReplay = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5" /><path d="M4 4v4.5h4.5" /></svg>
);
export const IconDownload = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" /></svg>
);
export const IconTrash = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
);
export const IconBug = ({ size }: P) => (
  <svg {...base(size)}><rect x="7" y="8" width="10" height="12" rx="5" /><path d="M12 8v12M9 5l1.5 2M15 5l-1.5 2M3 13h4M17 13h4M4 8l3 2M20 8l-3 2M4 19l3-2M20 19l-3-2" /></svg>
);
export const IconCheck = ({ size }: P) => (
  <svg {...base(size)}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);
export const IconMinus = ({ size }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="8" /><path d="M8.5 12h7" /></svg>
);
export const IconAlert = ({ size }: P) => (
  <svg {...base(size)}><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17.5v.01" /></svg>
);
export const IconPlug = ({ size }: P) => (
  <svg {...base(size)}><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" /></svg>
);
export const IconClock = ({ size }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
);
// Directional icons carry className="flip" so they mirror in RTL (see .flip in styles.css).
export const IconArrow = ({ size }: P) => (
  <svg {...base(size)} className="flip"><path d="M5 12h14m-5-5 5 5-5 5" /></svg>
);
export const IconBack = ({ size }: P) => (
  <svg {...base(size)} className="flip"><path d="M19 12H5m5-5-5 5 5 5" /></svg>
);
export const IconChevron = ({ size }: P) => (
  <svg {...base(size)} className="flip"><path d="m9 6 6 6-6 6" /></svg>
);
export const IconBuilder = ({ size }: P) => (
  <svg {...base(size)}><path d="M4 7h10M4 17h6M18 7h2M14 17h6" /><circle cx="16" cy="7" r="2" /><circle cx="12" cy="17" r="2" /></svg>
);
export const IconReports = ({ size }: P) => (
  <svg {...base(size)}><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></svg>
);
export const IconCopy = ({ size }: P) => (
  <svg {...base(size)}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>
);
export const IconSearch = ({ size }: P) => (
  <svg {...base(size)}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
);
export const IconClose = ({ size }: P) => (
  <svg {...base(size)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const Logo = ({ size = 18 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <path d="M11 8.5v15l12-7.5z" fill="#DAC2B2" />
    <path d="M7 7.5v17" stroke="#DAC2B2" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
);
