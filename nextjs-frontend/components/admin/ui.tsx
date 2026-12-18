import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

export type Actions = {
  busy: boolean;
  run: <T>(action: () => Promise<T>, success: string | ((result: T) => string), confirmation?: string) => Promise<boolean>;
};

const integer = new Intl.NumberFormat();
export const num = (value: number) => integer.format(value);
export const formatDate = (value: string | null) => value
  ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const timestamp = (value: string | null) => value ? new Date(value).toLocaleString() : '—';
export const latency = (ms: number | null) => ms == null ? '—' : num(ms) + ' ms';

export function bytes(value: number) {
  const unit = value > 0 ? Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4) : 0;
  return (value / (1024 ** unit)).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit];
}

export function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="ops-panel">
    <header><h2>{title}</h2>{actions && <div className="ops-actions">{actions}</div>}</header>
    {children}
  </section>;
}

export function Status({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'neutral'; children: ReactNode }) {
  return <span className="ops-status" data-tone={tone}>{children}</span>;
}

export function Table({ columns, children, label }: { columns: string[]; children: ReactNode; label: string }) {
  return <div className="ops-scroll" tabIndex={0} role="region" aria-label={label}>
    <table>
      <thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

export function ReleaseTrials({ count, run, busy }: Actions & { count: number }) {
  return <button disabled={busy || !count} onClick={() => run(
     () => api.expireStaleResponseLabTrials(),
    ({ affected }) => 'Interrupted ' + num(affected) + ' stale generation ' + (affected === 1 ? 'trial.' : 'trials.'),
    'Interrupt generation for trials whose leases have expired? Active leases will stay in place.'
  )}>Release stuck trials ({num(count)})</button>;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed. Check the server connection.';
}

// Keep the last good response during refresh. Ignore obsolete requests after
// navigation or faster subsequent refreshes, including debounced log searches.
export function useResource<T>(load: () => Promise<T>, revision: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setPending(true);
    load().then(result => {
      if (!active) return;
      setData(result);
      setError('');
    }, err => {
      if (active) setError(message(err));
    }).finally(() => { if (active) setPending(false); });
    return () => { active = false; };
  }, [load, revision, attempt]);
  const feedback = error
    ? <div className="ops-notice" role="alert">{error} {data && 'Showing previous results.'}
        <button onClick={() => setAttempt(n => n + 1)}>Retry</button>
      </div>
    : data === undefined && <div className="ops-loading" role="status">
        <span>Loading operational data…</span><div className="atlas-skeleton" /><div className="atlas-skeleton" />
      </div>;
  return { data, feedback, pending, error };
}
