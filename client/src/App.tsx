import { useEffect, useState } from 'react';
import { BarChart3, CalendarDays, Users } from 'lucide-react';
import { currentMonth } from './api.ts';
import { MonthView } from './components/MonthView.tsx';
import { PeopleView } from './components/PeopleView.tsx';
import { SummaryView } from './components/SummaryView.tsx';
import { ToastProvider, cx } from './components/ui.tsx';
import { MONTH_RE } from '../../shared/pricing.ts';

type Tab = 'month' | 'summary' | 'people';
type View = { tab: Tab; month: string; year: number };

// The tab, month and year live in the URL hash so reloads and the back button behave.
function readHash(prev?: View): View {
  const [tab, arg] = location.hash.slice(1).split('/');
  const month = prev?.month ?? currentMonth();
  const year = prev?.year ?? Number(currentMonth().slice(0, 4));
  if (tab === 'people') return { tab: 'people', month, year };
  if (tab === 'summary') return { tab: 'summary', month, year: arg && /^\d{4}$/.test(arg) ? Number(arg) : year };
  return { tab: 'month', month: arg && MONTH_RE.test(arg) ? arg : month, year };
}
const hashFor = (v: View) => (v.tab === 'people' ? '#people' : v.tab === 'summary' ? `#summary/${v.year}` : `#month/${v.month}`);

/**
 * History model, so the phone's back button walks back one screen at a time:
 * the month view is the root; Resumo and Pessoas sit one step above it (depth 1); a month opened
 * from Resumo sits on top of that (depth 2). Changing month or year replaces the current step.
 */
const depth = (): number => history.state?.depth ?? 0;

export default function App() {
  const [view, setView] = useState(() => readHash());
  useEffect(() => {
    const onHash = () => setView((v) => readHash(v));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const show = (next: View, how: 'push' | 'replace', d = depth()) => {
    const hash = hashFor(next);
    if (how === 'push') history.pushState({ depth: d }, '', hash);
    else history.replaceState({ ...history.state, depth: d }, '', hash);
    setView(next);
    window.scrollTo(0, 0);
  };

  /** Bottom navigation. */
  const goTab = (tab: Tab) => {
    if (tab === view.tab && depth() < 2) return;
    if (tab === 'month') {
      if (depth() > 0) history.go(-depth()); // back to the root month view
      else show({ ...view, tab }, 'replace');
      return;
    }
    show({ ...view, tab }, depth() === 0 ? 'push' : 'replace', depth() === 0 ? 1 : depth());
  };

  return (
    <ToastProvider>
      <div className="mx-auto min-h-dvh max-w-md">
        {view.tab === 'month' ? (
          <MonthView month={view.month} setMonth={(m) => show({ ...view, month: m }, 'replace')} />
        ) : view.tab === 'summary' ? (
          <SummaryView
            year={view.year}
            setYear={(y) => show({ ...view, year: y }, 'replace')}
            openMonth={(m) => show({ ...view, tab: 'month', month: m }, 'push', depth() + 1)}
          />
        ) : (
          <PeopleView />
        )}
      </div>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto grid max-w-md grid-cols-3">
          {(
            [
              ['month', 'Mês', CalendarDays],
              ['summary', 'Resumo', BarChart3],
              ['people', 'Pessoas', Users],
            ] as const
          ).map(([tab, label, Icon]) => (
            <button
              key={tab}
              onClick={() => goTab(tab)}
              className={cx('flex flex-col items-center gap-0.5 pt-2 text-xs font-medium', view.tab === tab ? 'text-amber-300' : 'text-slate-500')}
            >
              <Icon size={22} />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </ToastProvider>
  );
}
