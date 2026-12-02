type P = { className?: string };
const base = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const PhoneIcon = ({ className }: P) => (
  <svg {...base} className={className}><path fill="currentColor" d="M6 3h3l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3C10 21 3 14 3 6a3 3 0 0 1 3-3z" /></svg>
);
export const BackspaceIcon = ({ className }: P) => (
  <svg {...base} className={className}><path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7z" /><path d="m11 9 6 6m0-6-6 6" /></svg>
);
export const MicIcon = ({ className, off }: P & { off?: boolean }) => (
  <svg {...base} className={className}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />{off && <path d="M4 4l16 16" />}</svg>
);
export const PauseIcon = ({ className }: P) => <svg {...base} className={className}><path d="M9 5v14M15 5v14" /></svg>;
export const GridIcon = ({ className }: P) => (
  <svg {...base} strokeWidth={3.500} className={className}>
    <path d="M6 5h.01M12 5h.01M18 5h.01M6 11h.01M12 11h.01M18 11h.01M6 17h.01M12 17h.01M18 17h.01" />
  </svg>
);
