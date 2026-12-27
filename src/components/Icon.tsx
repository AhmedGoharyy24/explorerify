const d: Record<string, string> = {
  recent: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9Z', star: 'M12 4l2.5 5.2 5.5.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.5-.8z', collection: 'M4 7h12v12H4zM8 7V4h12v12h-4', smart: 'M13 3L5 14h6l-1 7 8-11h-6z', chart: 'M5 20V11M12 20V4M19 20v-6', plus: 'M12 5v14M5 12h14', search: 'M11 18a7 7 0 1 1 7-7 7 7 0 0 1-7 7ZM16 16l5 5',
  home: 'M3 11 12 4l9 7M6 9.5V20h12V9.5', drives: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01', desktop: 'M3 5h18v11H3zM9 20h6M12 16v4',
  downloads: 'M12 4v11M7 11l5 5 5-5M5 20h14', documents: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', pictures: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  videos: 'M4 6h16v12H4zM10 9l5 3-5 3z', music: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3ZM19 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3Z',
  back: 'M15 5l-7 7 7 7', forward: 'M9 5l7 7-7 7', up: 'M12 19V5M6 11l6-6 6 6', refresh: 'M20 12a8 8 0 1 1-2.5-5.8M20 4v4h-4', panel: 'M4 5h16v14H4zM15 5v14',
  folder: 'M3 6h6l2 2h10v11H3z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4', video: 'M4 6h16v12H4zM10 9l5 3-5 3z', audio: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3M19 16a3 3 0 1 1-3-3',
  document: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', code: 'M8 7l-5 5 5 5M16 7l5 5-5 5', archive: 'M4 4h16v5H4zM5 9v11h14V9M10 13h4', app: 'M4 5h16v14H4zM4 9h16', other: 'M6 3h8l4 4v14H6zM14 3v4h4', cloud: 'M7 18a4 4 0 0 1 0-8 5 5 0 0 1 10-1 4.5 4.5 0 0 1 0 9z',
};
export const Icon = ({ name, size = 20 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d[name] ?? d.other} /></svg>
);
