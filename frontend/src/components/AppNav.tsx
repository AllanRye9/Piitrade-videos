import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, Compass, Bell, User, Plus, Store, PlusCircle, Handshake } from 'lucide-react';
import { PIITRADE_PATHS, piitradeUrl } from '../lib/config';

interface NavProps {
  onUploadClick: () => void;
  onNotificationsClick: () => void;
  unreadCount: number;
}

function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -top-1 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-like text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-canvas">
      {count > 9 ? '9+' : count}
    </span>
  );
}

function useIsActive() {
  const { pathname } = useLocation();
  return (to: string) => (to === '/' ? pathname === '/' : pathname.startsWith(to));
}

/**
 * Phone / tablet bottom tab bar. It sits BELOW the video stage in normal layout (never over it), so the
 * picture keeps its full area and aspect ratio. The centre button is the upload action.
 */
export function BottomNav({ onUploadClick, onNotificationsClick, unreadCount }: NavProps) {
  const isActive = useIsActive();
  const item = (active: boolean) =>
    `relative flex flex-1 flex-col items-center justify-center gap-0.5 h-full text-[10px] font-semibold ${active ? 'text-fg' : 'text-fg-faint hover:text-fg-muted'}`;

  const tab = (to: string, label: string, icon: ReactNode) => (
    <Link to={to} aria-current={isActive(to) ? 'page' : undefined} className={item(isActive(to))}>
      {icon}
      {label}
    </Link>
  );

  return (
    <nav aria-label="Main" className="lg:hidden shrink-0 safe-bottom safe-left safe-right bg-canvas border-t border-line">
      <div className="flex h-[52px] items-stretch">
        {tab('/', 'Home', <Home size={22} strokeWidth={isActive('/') ? 2.6 : 2} />)}
        {tab('/discover', 'Discover', <Compass size={22} strokeWidth={isActive('/discover') ? 2.6 : 2} />)}
        <div className="flex flex-1 items-center justify-center">
          <button
            type="button"
            onClick={onUploadClick}
            aria-label="Upload a video"
            className="flex h-9 w-12 items-center justify-center rounded-[12px] bg-brand-orange text-white shadow-[0_0_0_2px_rgba(255,179,71,0.9)_inset] hover:brightness-110"
          >
            <Plus size={22} strokeWidth={2.8} />
          </button>
        </div>
        <button type="button" onClick={onNotificationsClick} className={item(false)} aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}>
          <span className="relative">
            <Bell size={22} />
            <Badge count={unreadCount} />
          </span>
          Inbox
        </button>
        {tab('/profile', 'Me', <User size={22} strokeWidth={isActive('/profile') ? 2.6 : 2} />)}
      </div>
    </nav>
  );
}

/**
 * Desktop side rail (large screens only). Navigation and links live here so the centre of the screen
 * is just the video and its actions.
 */
export function SideNav({ onUploadClick, onNotificationsClick, unreadCount }: NavProps) {
  const isActive = useIsActive();
  const row = (active: boolean) =>
    `relative flex items-center gap-3.5 rounded-card px-3.5 py-3 text-[15px] font-bold w-full text-left ${active ? 'bg-white/10 text-fg' : 'text-fg-muted hover:bg-white/5 hover:text-fg'}`;

  return (
    <aside aria-label="Sidebar" className="hidden lg:flex w-64 shrink-0 flex-col border-r border-line bg-canvas px-3 py-4 overflow-y-auto themed-scroll">
      <Link to="/" aria-label="Piitrade Videos home" className="flex items-center gap-2.5 px-2.5 pb-5">
        <span className="w-9 h-9 rounded-[11px] bg-brand-orange flex items-center justify-center text-white font-extrabold text-xl leading-none">P</span>
        <span className="text-fg font-extrabold text-[17px] tracking-tight">
          Piitrade <span className="text-fg-faint font-semibold">Videos</span>
        </span>
      </Link>

      <nav aria-label="Primary" className="flex flex-col gap-1">
        <Link to="/" aria-current={isActive('/') ? 'page' : undefined} className={row(isActive('/'))}>
          <Home size={22} /> For you
        </Link>
        <Link to="/discover" aria-current={isActive('/discover') ? 'page' : undefined} className={row(isActive('/discover'))}>
          <Compass size={22} /> Discover
        </Link>
        <button type="button" onClick={onNotificationsClick} className={row(false)} aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}>
          <span className="relative">
            <Bell size={22} />
            <Badge count={unreadCount} />
          </span>
          Notifications
        </button>
        <Link to="/profile" aria-current={isActive('/profile') ? 'page' : undefined} className={row(isActive('/profile'))}>
          <User size={22} /> Profile
        </Link>
      </nav>

      <button
        type="button"
        onClick={onUploadClick}
        className="mt-4 flex h-11 items-center justify-center gap-2 rounded-full bg-brand-orange text-[15px] font-bold text-canvas hover:brightness-110"
      >
        <Plus size={20} strokeWidth={2.6} /> Upload video
      </button>

      <div className="mt-6 border-t border-line pt-4 flex flex-col gap-1">
        <p className="px-3.5 pb-1 text-xs font-semibold text-fg-faint">On piitrade.com</p>
        <a href={piitradeUrl(PIITRADE_PATHS.browse)} target="_blank" rel="noopener noreferrer" className={row(false)}>
          <Store size={20} className="text-brand-orange" /> Browse listings
        </a>
        <a href={piitradeUrl(PIITRADE_PATHS.sell)} target="_blank" rel="noopener noreferrer" className={row(false)}>
          <PlusCircle size={20} className="text-brand-orange" /> Sell something
        </a>
        <Link to="/partners" className={row(false)}>
          <Handshake size={20} className="text-brand-orange" /> Partner with us
        </Link>
      </div>

      <div className="mt-auto pt-6 px-3.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-faint">
        <Link to="/legal/terms" className="hover:text-fg-muted">Terms</Link>
        <Link to="/legal/privacy" className="hover:text-fg-muted">Privacy</Link>
        <Link to="/legal/dmca" className="hover:text-fg-muted">Copyright</Link>
      </div>
    </aside>
  );
}
