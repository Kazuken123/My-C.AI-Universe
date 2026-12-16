import { useCallback, useEffect, useState } from 'react';
import type { AdminLog } from '@/types/api';
import { api } from '@/lib/api';
import { message, num, Panel, Table, timestamp, useResource, type Actions } from './ui';

const rateLimits = () => api.getAdminRateLimits();
const limiters = { global: 'Global', auth: 'Authentication', sensitiveAi: 'Sensitive AI' } as const;
type Limiter = keyof typeof limiters;
type Level = AdminLog['level'] | 'all';

function LogStream({ revision, busy, run }: Actions & { revision: number }) {
  const [level, setLevel] = useState<Level>('all');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const load = useCallback(() => api.getAdminLogs({ level, search, limit: 250 }), [level, search]);
  const { data, feedback, pending } = useResource(load, revision);

  async function copyLine(row: AdminLog) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(row));
      setCopyStatus('Copied log ' + row.id);
    } catch (error) {
      setCopyStatus('Copy failed. ' + message(error));
    }
  }

  return <Panel title="Live server logs" actions={<button className="ops-danger" disabled={busy}
    onClick={() => run(() => api.clearAdminLogs(), 'Log buffer cleared.',
      'Clear all retained entries on this server? Lifetime counters will be preserved.')}>Clear Buffer</button>}>
    <div className="ops-tools">
      <select aria-label="Log level" value={level} onChange={e => setLevel(e.target.value as Level)}>
        <option value="all">All levels</option><option value="error">Errors</option>
        <option value="warn">Warnings</option><option value="info">Info</option>
      </select>
      <input type="search" aria-label="Search logs" maxLength={200} placeholder="Path, message, request ID or error"
        value={query} onChange={e => setQuery(e.target.value)} />
      {data && <span className="ops-muted">{num(data.logs.length)} matching · Last 250 retained</span>}
    </div>
    {feedback}
    {data && <>
      <p className="ops-caption">Since {timestamp(data.stats.startedAt)} · {num(data.stats.totalLogs)} entries · {num(data.stats.errorCount)} errors · {num(data.stats.warnCount)} warnings</p>
      {copyStatus && <p className="ops-caption" role="status">{copyStatus}</p>}
      <div className="ops-logs" aria-busy={pending}>
        {!data.logs.length && <p className="ops-empty">No retained logs match these filters.</p>}
        {data.logs.map(row => {
          const meta = row.meta;
          const summary = [meta.method, meta.path, meta.status, meta.durationMs != null ? String(meta.durationMs) + ' ms' : null,
            typeof meta.error === 'string' ? meta.error : null, meta.requestId].filter(Boolean).join(' ');
          return <div className="ops-log" key={row.id}>
            <details>
              <summary>
                <time>{timestamp(row.timestamp)}</time>
                <b data-tone={row.level === 'error' ? 'bad' : row.level === 'warn' ? 'warn' : undefined}>{row.level}</b>
                <span>{row.message} <span className="ops-muted">{summary}</span></span>
              </summary>
              <pre>{JSON.stringify(meta, null, 2)}</pre>
            </details>
            <button onClick={() => copyLine(row)} aria-label={'Copy log ' + row.id}>Copy</button>
          </div>;
        })}
      </div>
    </>}
  </Panel>;
}

export function Security({ revision, ...actions }: Actions & { revision: number }) {
  const { run, busy } = actions;
  const [key, setKey] = useState('');
  const [limiter, setLimiter] = useState('all');
  const { data, feedback } = useResource(rateLimits, revision);
  const names = Object.keys(limiters) as Limiter[];
  const blocked = names.flatMap(id => (data?.[id].throttled ?? []).map(entry => ({ ...entry, id })));
  const unblock = (target: string, group: string) => run(
    () => api.unblockClient(target, group), ({ removed }) => removed ? 'Unblocked ' + target + '.' : 'No matching rate limit entry.'
  );
  return <>
    <Panel title="Rate limiters" actions={<span>Keys observed by this server</span>}>
      {feedback}
      {data && <dl className="ops-metrics ops-limits">{names.map(id =>
        <div key={id}><dt>{limiters[id]}</dt><dd data-tone={data[id].throttledCount ? 'warn' : undefined}>{num(data[id].throttledCount)} throttled</dd>
          <dd>{num(data[id].activeKeysCount)} active keys</dd></div>
      )}</dl>}
      {data && (blocked.length ?
        <Table columns={['Limiter', 'Client', 'Requests', 'Retry in', 'Action']} label="Throttled clients">
          {blocked.map(entry => <tr key={entry.id + entry.key}>
            <td>{limiters[entry.id]}</td><td><code>{entry.key}</code></td>
            <td className="ops-number">{entry.count} / {entry.maxRequests}</td>
            <td className="ops-number">{entry.retryAfterSeconds}s</td>
            <td><button disabled={busy} onClick={() => unblock(entry.key, entry.id)}>Unblock</button></td>
          </tr>)}
        </Table> : <p className="ops-empty">No throttled clients in this snapshot.</p>)}
      <form className="ops-tools" onSubmit={async event => {
        event.preventDefault();
        if (await unblock(key.trim(), limiter)) setKey('');
      }}>
        <input type="text" aria-label="Client key" placeholder="ip:… or user:…" required maxLength={128}
          title="Start with ip: or user: followed by an address or ID" pattern="(ip:|user:)[a-zA-Z0-9._:\-]+"
          value={key} onChange={e => setKey(e.target.value)} />
        <select aria-label="Limiter to reset" value={limiter} onChange={e => setLimiter(e.target.value)}>
          <option value="all">All limiters</option>
          {names.map(id => <option value={id} key={id}>{limiters[id]}</option>)}
        </select>
        <button type="submit" disabled={busy}>Unblock key</button>
      </form>
    </Panel>
    <LogStream revision={revision} {...actions} />
  </>;
}
