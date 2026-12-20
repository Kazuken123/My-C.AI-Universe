'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import '@/styles/admin.css';
import { api } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import type { AdminOperations, AdminProbes } from '@/types/api';
import { CommandCenter } from '@/components/admin/CommandCenter';
import { Compute } from '@/components/admin/Compute';
import { Users } from '@/components/admin/Users';
import { Moderation } from '@/components/admin/Moderation';
import { Security } from '@/components/admin/Security';
import { Maintenance } from '@/components/admin/Maintenance';
import { Status, message, num, timestamp, useResource, type Actions } from '@/components/admin/ui';

const workspaces = ['Command Center', 'AI & Compute', 'Users & RBAC', 'Content & Moderation', 'Security & Live Logs', 'Database & Maintenance'] as const;
type Workspace = typeof workspaces[number];

function UserDirectory({ revision, currentUserId, ...actions }: Actions & { revision: number; currentUserId: string }) {
  const { data, feedback } = useResource(loadUsers, revision);
  return <>{feedback}{data && <Users users={data} currentUserId={currentUserId} {...actions} />}</>;
}

const loadUsers = () => api.getAdminUsers();
const loadContent = () => Promise.all([api.getAdminCharacters(), api.getAdminStories(), api.getQuarantinedMemories()]);
const loadOperations = () => api.getAdminOperations();

function Content({ revision, quarantinedCount, ...actions }: Actions & { revision: number; quarantinedCount: number }) {
  const { data, feedback } = useResource(loadContent, revision);
  return <>{feedback}{data && <Moderation characters={data[0]} stories={data[1]} memories={data[2]}
    quarantinedCount={quarantinedCount} {...actions} />}</>;
}

function Health({ ops, probes, stale }: { ops?: AdminOperations; probes?: AdminProbes; stale: boolean }) {
  if (stale) return <Status tone="bad">Refresh failed</Status>;
  if (!ops) return <Status tone="neutral">Checking</Status>;
  if (!ops.database.ok || ops.readiness.some(c => c.status === 'fail' && c.severity === 'critical')) {
    return <Status tone="bad">Critical</Status>;
  }
  if (ops.readiness.some(c => c.status === 'fail') || probes && [probes.memory, probes.ollama, probes.colab_glm, probes.database].some(p => p.ok === false)) {
    return <Status tone="warn">Needs attention</Status>;
  }
  return <Status tone="ok">{probes ? 'Checks passed' : 'Ready · unprobed'}</Status>;
}

function uptime(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function Uptime({ seconds }: { seconds: number }) {
  const [elapsed, setElapsed] = useState(seconds);
  useEffect(() => {
    const start = performance.now();
    setElapsed(seconds);
    const timer = window.setInterval(() => {
      setElapsed(seconds + Math.floor((performance.now() - start) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [seconds]);
  return <span>Up <b>{uptime(elapsed)}</b></span>;
}

function OperationsConsole({ currentUserId }: { currentUserId: string }) {
  const [workspace, setWorkspace] = useState<Workspace>('Command Center');
  const [revision, refresh] = useState(0);
  const [interval, setIntervalSeconds] = useState(0);
  const [probes, setProbes] = useState<AdminProbes>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const [question, setQuestion] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const resolve = useRef<(confirmed: boolean) => void>(() => {});
  const { data: ops, feedback, pending, error } = useResource(loadOperations, revision);
  const reload = () => refresh(n => n + 1);

  useEffect(() => {
    if (!interval || busy || pending) return;
    const timer = window.setInterval(() => { if (!document.hidden) refresh(n => n + 1); }, interval * 1000);
    return () => window.clearInterval(timer);
  }, [interval, busy, pending]);

  useEffect(() => {
    if (question) dialog.current?.showModal();
  }, [question]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const run: Actions['run'] = async (action, success, confirmation) => {
    if (busy) return false;
    setBusy(true);
    setNotice(undefined);
    try {
      if (confirmation) {
        const confirmed = await new Promise<boolean>(done => {
          resolve.current = done;
          setQuestion(confirmation);
        });
        if (!confirmed) return false;
      }
      const result = await action();
      const text = typeof success === 'function' ? success(result) : success;
      setNotice({ text, error: false });
      reload();
      return true;
    } catch (err) {
      setNotice({ text: message(err), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const probe = () => run(async () => {
    const result = await api.probeAdminServices();
    setProbes(result);
    return result;
  }, result => {
    const checks = { Database: result.database, GLM: result.colab_glm, Memory: result.memory, Ollama: result.ollama };
    return Object.entries(checks).map(([name, status]) =>
      name + ' ' + (status.ok == null ? 'not set' : status.ok ? status.latencyMs + ' ms' : 'failed')
    ).join(' · ');
  });
  const download = () => run(async () => {
    const [snapshot, rateLimiters, { logs }] = await Promise.all([
      api.getAdminOperations(), api.getAdminRateLimits(), api.getAdminLogs({ limit: 250 })
    ]);
    const contents = JSON.stringify({ ...snapshot, probes, rateLimiters, logs }, null, 2);
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `universe-diagnostics-${snapshot.capturedAt.replace(/[:.]/g, '-')}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'Diagnostics download started.');

  const actions = { busy, run };
  return <div className="ops-console">
    <div className="ops-wrap">
      <header className="ops-heading">
        <div><span className="ops-eyebrow">My C.AI Universe / Admin</span><h1>Operations Console</h1></div>
        {ops && <div className="ops-capture">{pending ? 'Refreshing…' : 'Last snapshot'} <time>{timestamp(ops.capturedAt)}</time></div>}
      </header>
      <div className="ops-bar">
        <div className="ops-pulse">
          <Health ops={ops} probes={probes} stale={Boolean(error)} />
          {ops && <>
            <Uptime seconds={ops.runtime.uptimeSeconds} />
            <button type="button" onClick={() => setWorkspace('Security & Live Logs')} data-tone={ops.logStats.errorCount ? 'bad' : undefined}>
              <b>{num(ops.logStats.errorCount)}</b> errors
            </button>
          </>}
        </div>
        <div className="ops-actions">
          <label>Auto <select aria-label="Auto-refresh" value={interval} onChange={e => setIntervalSeconds(Number(e.target.value))}>
            {[0, 15, 30, 60].map(n => <option key={n} value={n}>{n ? n + 's' : 'Off'}</option>)}
          </select></label>
          <button disabled={busy} className="ops-primary" onClick={probe}>Probe Services</button>
          <button disabled={busy || pending} onClick={reload}>Refresh All</button>
          <button disabled={busy} onClick={download}>Export Diagnostics JSON</button>
          <Link href="/">Universe Home ↗</Link>
        </div>
      </div>
      {notice && <div className="ops-notice" role={notice.error ? 'alert' : 'status'}>
        {notice.text}<button aria-label="Dismiss notification" onClick={() => setNotice(undefined)}>Dismiss</button>
      </div>}
      <nav className="ops-nav" aria-label="Operations workspaces">
        {workspaces.map(name => <button key={name} aria-pressed={workspace === name}
          onClick={() => { setWorkspace(name); setNotice(undefined); }}>{name}</button>)}
      </nav>
      <div className="ops-stack">
        {feedback}
        {ops && workspace === 'Command Center' && <CommandCenter ops={ops} probes={probes} probe={probe} busy={busy} />}
        {ops && workspace === 'AI & Compute' && <Compute ops={ops} revision={revision} clearProbes={() => setProbes(undefined)} {...actions} />}
        {workspace === 'Users & RBAC' && <UserDirectory currentUserId={currentUserId} revision={revision} {...actions} />}
        {workspace === 'Content & Moderation' && <Content revision={revision}
          quarantinedCount={ops?.activity.characterMemoriesByVisibility.quarantined ?? 0} {...actions} />}
        {workspace === 'Security & Live Logs' && <Security revision={revision} {...actions} />}
        {ops && workspace === 'Database & Maintenance' && <Maintenance ops={ops} download={download} clearProbes={() => setProbes(undefined)} {...actions} />}
      </div>
    </div>
    <dialog className="ops-dialog" ref={dialog} aria-labelledby="ops-confirm-title" aria-describedby="ops-confirm-question"
      onClose={event => { setQuestion(''); resolve.current(event.currentTarget.returnValue === 'confirm'); event.currentTarget.returnValue = ''; }}>
      <h2 id="ops-confirm-title">Confirm action</h2>
      <p id="ops-confirm-question">{question}</p>
      <form method="dialog" className="ops-actions">
        <button value="cancel">Cancel</button><button className="ops-primary" value="confirm">Confirm</button>
      </form>
    </dialog>
  </div>;
}

export default function AdminPage() {
  const { user, loading } = useAuth();
  if (loading) return <div className="ops-console ops-gate" role="status">Verifying administrator session…</div>;
  if (user?.role !== 'admin') return <div className="ops-console ops-gate">
    <section className="admin-denied-card">
      <h1>Restricted Admin Area</h1>
      <p>Sign in with an administrator account to access the Operations Console.</p>
      <div className="ops-actions"><Link href="/auth?return=/admin">Sign In as Administrator</Link><Link href="/">Return Home</Link></div>
    </section>
  </div>;
  return <OperationsConsole key={user.id} currentUserId={user.id} />;
}
