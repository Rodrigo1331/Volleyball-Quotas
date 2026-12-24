import { useEffect, useState } from 'react';
import { CalendarDays, Users } from 'lucide-react';
import { currentMonth } from './api.ts';
import { MonthView } from './components/MonthView.tsx';
import { PeopleView } from './components/PeopleView.tsx';
import { ToastProvider, cx } from './components/ui.tsx';
import { MONTH_RE } from '../../shared/pricing.ts';

type Tab = 'month' | 'people';

// Keep the tab and month in the URL hash so reloads and the back button behave.
function readHash(): { tab: Tab; month: string } {
  const [tab, month] = location.hash.slice(1).split('/');
  return { tab: tab === 'people' ? 'people' : 'month', month: month && MONTH_RE.test(month) ? month : currentMonth() };
}

export default function App() {
  const [state, setState] = useState(readHash);
  useEffect(() => {
    const onHash = () => setState(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (tab: Tab, month = state.month) => {
    const hash = tab === 'people' ? '#people' : `#month/${month}`;
    if (location.hash === hash) return;
    if (tab === 'people') {
      // a real step, so the phone's back button returns to the month instead of closing the app
      history.pushState({ tab: 'people' }, '', hash);
    } else if (state.tab === 'people' && history.state?.tab === 'people') {
      history.back(); // undo that step; the hashchange listener updates the screen
      return;
    } else {
      history.replaceState(null, '', hash); // moving between months doesn't pile up history
    }
    setState({ tab, month });
    window.scrollTo(0, 0);
  };

  return (
    <ToastProvider>
      <div className="mx-auto min-h-dvh max-w-md">
        {state.tab === 'month' ? <MonthView month={state.month} setMonth={(m) => go('month', m)} /> : <PeopleView />}
      </div>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto grid max-w-md grid-cols-2">
          {(
            [
              ['month', 'Mês', CalendarDays],
              ['people', 'Pessoas', Users],
            ] as const
          ).map(([tab, label, Icon]) => (
            <button
              key={tab}
              onClick={() => go(tab)}
              className={cx('flex flex-col items-center gap-0.5 pt-2 text-xs font-medium', state.tab === tab ? 'text-amber-300' : 'text-slate-500')}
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
