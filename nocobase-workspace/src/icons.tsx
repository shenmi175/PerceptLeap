import React, { type SVGProps } from "react";

type Props = SVGProps<SVGSVGElement>;
const Icon = ({ children, ...props }: Props) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
);

export const PageIcon = (props: Props) => <Icon {...props}><path d="M6 2.8h8l4 4V21H6z"/><path d="M14 2.8V7h4"/></Icon>;
export const SearchIcon = (props: Props) => <Icon {...props}><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></Icon>;
export const PlusIcon = (props: Props) => <Icon {...props}><path d="M12 5v14M5 12h14"/></Icon>;
export const ClockIcon = (props: Props) => <Icon {...props}><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/></Icon>;
export const MenuIcon = (props: Props) => <Icon {...props}><path d="M4 7h16M4 12h16M4 17h16"/></Icon>;
export const MoreIcon = (props: Props) => <Icon {...props}><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/></Icon>;
export const LogoutIcon = (props: Props) => <Icon {...props}><path d="M10 5H5v14h5M14 8l4 4-4 4M8 12h10"/></Icon>;
export const TrashIcon = (props: Props) => <Icon {...props}><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/></Icon>;
export const ExternalIcon = (props: Props) => <Icon {...props}><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6H5V6h6"/></Icon>;
export const CloseIcon = (props: Props) => <Icon {...props}><path d="m6 6 12 12M18 6 6 18"/></Icon>;
export const StarIcon = (props: Props) => <Icon {...props}><path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></Icon>;
export const SharedIcon = (props: Props) => <Icon {...props}><circle cx="9" cy="9" r="3"/><circle cx="17" cy="10" r="2.3"/><path d="M3.5 20c.5-3.4 2.3-5 5.5-5s5 1.6 5.5 5M14 15.4c3.3-.7 5.4.7 6 3.6"/></Icon>;
export const TemplateIcon = (props: Props) => <Icon {...props}><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></Icon>;
export const ChevronIcon = (props: Props) => <Icon {...props}><path d="m9 6 6 6-6 6"/></Icon>;
export const CommentIcon = (props: Props) => <Icon {...props}><path d="M4 5h16v12H9l-5 4z"/></Icon>;
export const HistoryIcon = (props: Props) => <Icon {...props}><path d="M4 5v5h5"/><path d="M5.2 10A8 8 0 1 1 6 17.2M12 8v5l3 2"/></Icon>;
export const ShareIcon = (props: Props) => <Icon {...props}><circle cx="18" cy="5" r="2.2"/><circle cx="6" cy="12" r="2.2"/><circle cx="18" cy="19" r="2.2"/><path d="m8 11 8-5M8 13l8 5"/></Icon>;
export const SparkleIcon = (props: Props) => <Icon {...props}><path d="m12 2 1.5 5.5L19 9l-5.5 1.5L12 16l-1.5-5.5L5 9l5.5-1.5zM19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7z"/></Icon>;
export const MoonIcon = (props: Props) => <Icon {...props}><path d="M20 15.5A8.4 8.4 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5z"/></Icon>;
export const SunIcon = (props: Props) => <Icon {...props}><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/></Icon>;
export const TableIcon = (props: Props) => <Icon {...props}><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M9 4v16"/></Icon>;
export const BoardIcon = (props: Props) => <Icon {...props}><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M9 4v16M15 4v16"/></Icon>;
export const CalendarIcon = (props: Props) => <Icon {...props}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/></Icon>;
export const GalleryIcon = (props: Props) => <Icon {...props}><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="2"/><path d="m4 18 5-5 3 3 2-2 6 5"/></Icon>;
export const ChartIcon = (props: Props) => <Icon {...props}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></Icon>;
export const SidebarIcon = (props: Props) => <Icon {...props}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></Icon>;
export const OutlineIcon = (props: Props) => <Icon {...props}><path d="M5 6h14M8 12h11m-8 6h8"/></Icon>;
export const LinkIcon = (props: Props) => <Icon {...props}><path d="m10 13 4-4m-7 7-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m4 0 1-1a3.5 3.5 0 0 1 5 5l-4 4a3.5 3.5 0 0 1-5 0" transform="translate(1 0)"/></Icon>;
export const PropertiesIcon = (props: Props) => <Icon {...props}><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h4m-4 5h8m0-5h.01"/></Icon>;
export const FocusIcon = (props: Props) => <Icon {...props}><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><rect x="9" y="9" width="6" height="6" rx="1"/></Icon>;
export const FolderIcon = (props: Props) => <Icon {...props}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></Icon>;
export const SettingsIcon = (props: Props) => <Icon {...props}><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--surface-raised)"/><circle cx="15" cy="17" r="2.5" fill="var(--surface-raised)"/></Icon>;
