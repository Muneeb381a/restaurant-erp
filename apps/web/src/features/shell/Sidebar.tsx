import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router-dom';
import { BrandMark } from '../../components/BrandLogo';
import { Icon, type IconName } from '../../components/Icon';

export interface NavItem {
  to?: string;
  icon: IconName;
  label: string;
  onClick?: () => void;
  end?: boolean;
  /** One plain line saying what the place is for. */
  hint?: string;
  /** Small count on the item, e.g. busy tables. */
  badge?: { n: number; title: string };
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * The side menu of tablets and desktops. A full-height column in three parts: the restaurant at the top; the places grouped
 * by what you do (serve, money, manage) in the middle, which is all the space left and scrolls quietly when the screen is
 * short; and one slim bar at the bottom with the connection state, help and the fold button side by side (not three
 * stacked rows). Folded, it is a rail of icons whose names appear beside them on hover or focus.
 */
export function Sidebar({
  groups,
  expanded,
  canFold,
  folded,
  onToggle,
  restaurant,
  subtitle,
  logoVersion,
  live,
  polling,
  onHelp,
}: {
  groups: NavGroup[];
  expanded: boolean;
  canFold: boolean;
  folded: boolean;
  onToggle: () => void;
  restaurant: string;
  subtitle: string;
  logoVersion: number | null;
  live: boolean;
  polling: boolean;
  onHelp: () => void;
}) {
  const { t } = useTranslation();

  /** Name shown beside a folded icon. */
  const tip = (text: string): ReactNode =>
    expanded ? null : (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute start-full top-1/2 z-50 ms-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg ring-1 ring-white/10 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {text}
      </span>
    );

  // a little denser on short screens so the whole menu fits without scrolling
  const itemClass = (active: boolean): string =>
    `group relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-[0.9rem] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-emerald-400 [@media(max-height:760px)]:min-h-9 ${
      expanded ? '' : 'justify-center px-0'
    } ${
      active
        ? 'bg-emerald-500/15 text-white before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-emerald-400'
        : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
    }`;

  const glyph = (icon: IconName, active: boolean, badge?: NavItem['badge']): ReactNode => (
    <span
      className={`relative flex size-6 shrink-0 items-center justify-center transition-colors ${
        active ? 'text-emerald-300' : 'text-slate-400 group-hover:text-white'
      }`}
    >
      <Icon name={icon} size={20} />
      {badge && !expanded && (
        <span className="absolute -end-2 -top-1.5 flex min-w-[1rem] items-center justify-center rounded-full bg-amber-400 px-1 text-[0.62rem] font-bold leading-4 text-slate-900 ring-2 ring-slate-900">
          {badge.n}
        </span>
      )}
    </span>
  );

  const entry = (it: NavItem): ReactNode => {
    const content = (active: boolean): ReactNode => (
      <>
        {glyph(it.icon, active, it.badge)}
        {expanded && <span className="min-w-0 flex-1 truncate text-start">{it.label}</span>}
        {expanded && it.badge && (
          <span
            title={it.badge.title}
            className="ms-auto flex min-w-[1.35rem] items-center justify-center rounded-full bg-amber-400 px-1.5 text-xs font-bold leading-5 text-slate-900"
          >
            {it.badge.n}
          </span>
        )}
        {tip(it.badge ? `${it.label} · ${it.badge.title}` : it.label)}
      </>
    );
    return it.to ? (
      <NavLink
        key={it.label}
        to={it.to}
        end={it.end}
        aria-label={it.label}
        title={expanded ? it.hint : undefined}
        className={({ isActive }) => itemClass(isActive)}
      >
        {({ isActive }) => content(isActive)}
      </NavLink>
    ) : (
      <button
        key={it.label}
        type="button"
        aria-label={it.label}
        title={expanded ? it.hint : undefined}
        onClick={it.onClick}
        className={itemClass(false)}
      >
        {content(false)}
      </button>
    );
  };

  const status = polling
    ? t('shell.autoRefresh')
    : live
      ? t('shell.live')
      : t('shell.reconnecting');
  const statusHint = polling
    ? t('shell.pollingHint')
    : live
      ? t('shell.liveHint')
      : t('shell.offlineHint');

  /** A small square icon button of the bottom bar. */
  const barButton = (
    label: string,
    onClick: () => void,
    icon: ReactNode,
    extra: Record<string, unknown> = {},
  ): ReactNode => (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="group relative flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-400 outline-none transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:ring-2 focus-visible:ring-emerald-400"
      {...extra}
    >
      {icon}
      {tip(label)}
    </button>
  );

  return (
    <div
      className={`hidden shrink-0 flex-col border-e border-white/5 bg-gradient-to-b from-slate-900 to-[#0a101c] text-slate-300 transition-[width] duration-200 md:flex ${
        expanded ? 'w-60' : 'w-[4.5rem]'
      }`}
    >
      <Link
        to="/"
        aria-label={t('app.title')}
        className={`flex h-14 shrink-0 items-center gap-3 border-b border-white/10 outline-none focus-visible:bg-white/5 ${
          expanded ? 'px-4' : 'justify-center'
        }`}
      >
        <BrandMark version={logoVersion} size={34} />
        {expanded && (
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-semibold tracking-tight text-white">
              {restaurant || t('app.title')}
            </span>
            <span className="block truncate text-xs text-slate-400">{subtitle}</span>
          </span>
        )}
      </Link>

      <nav
        aria-label={t('shell.mainNav')}
        className={`nav-scroll min-h-0 flex-1 space-y-4 px-2.5 py-3 [@media(max-height:760px)]:space-y-3 [@media(max-height:760px)]:py-2 ${
          expanded ? 'overflow-y-auto' : 'overflow-visible'
        }`}
      >
        {groups.map((g, i) => (
          <div key={g.label} className="space-y-0.5">
            {expanded ? (
              <div className="px-3 pb-1 text-[0.65rem] font-semibold uppercase tracking-[0.1em] text-slate-500">
                {g.label}
              </div>
            ) : (
              i > 0 && <div className="mx-3 mb-3 border-t border-white/10" />
            )}
            {g.items.map((it) => entry(it))}
          </div>
        ))}
      </nav>

      {/* one slim bar: connection, help, fold. Folded, the same three stack as small icons. */}
      <div
        className={`shrink-0 border-t border-white/10 p-2 ${
          expanded ? 'flex items-center gap-1' : 'flex flex-col items-center gap-1'
        }`}
      >
        <div
          title={statusHint}
          className={`flex min-h-9 min-w-0 items-center gap-2 rounded-lg text-xs font-medium text-slate-300 ${
            expanded ? 'flex-1 px-2.5' : 'justify-center'
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${live ? 'bg-emerald-400' : 'animate-pulse bg-amber-400'}`}
          />
          {expanded ? (
            <span className="truncate">{status}</span>
          ) : (
            <span className="sr-only">{status}</span>
          )}
        </div>
        {barButton(t('help.open'), onHelp, <Icon name="info" size={19} />)}
        {canFold &&
          barButton(
            folded ? t('shell.expandMenu') : t('shell.foldMenu'),
            onToggle,
            <Icon
              name="chevronLeft"
              size={18}
              className={`transition-transform ${folded ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180'}`}
            />,
            { 'aria-expanded': !folded },
          )}
      </div>
    </div>
  );
}
