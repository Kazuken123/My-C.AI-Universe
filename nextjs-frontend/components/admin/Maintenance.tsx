import { api } from '@/lib/api';
import type { AdminOperations } from '@/types/api';
import { bytes, latency, num, Panel, ReleaseTrials, Status, Table, timestamp, type Actions } from './ui';

export function Maintenance({ ops, clearProbes, download, ...actions }: Actions & {
  ops: AdminOperations; download: () => void; clearProbes: () => void;
}) {
  const { runtime, database, activity, backgroundTasks: tasks } = ops;
  const resets = activity.passwordResets;
  const { busy, run } = actions;

  return <>
    <div className="ops-split">
      <Panel title={database.engineName} actions={<Status tone={database.ok ? 'ok' : 'bad'}>{database.ok ? 'Online' : 'Failed'} · {latency(database.latencyMs)}</Status>}>
        <dl className="ops-list">
          <div><dt>Node.js · {runtime.platform}</dt><dd>{runtime.nodeVersion}</dd></div>
          <div><dt>Resident memory</dt><dd>{bytes(runtime.rss)}</dd></div>
          <div><dt>Heap used / total</dt><dd>{bytes(runtime.heapUsed)} / {bytes(runtime.heapTotal)}</dd></div>
        </dl>
        <div className="ops-tools"><progress aria-label="Node heap usage" value={runtime.heapUsed} max={runtime.heapTotal || 1} /></div>
        <div className="ops-caption">Background tasks</div>
        <dl className="ops-list">
          <div><dt>Active</dt><dd>{num(tasks.activeCount)}</dd></div>
          <div><dt>Completed</dt><dd>{num(tasks.completedCount)}</dd></div>
          <div><dt>Failed</dt><dd data-tone={tasks.failedCount ? 'bad' : undefined}>{num(tasks.failedCount)}</dd></div>
        </dl>
        {tasks.recentTasks.length > 0 && <details className="ops-fold"><summary>Recent tasks</summary>
          {tasks.recentTasks.map((task, i) => <p key={i}>{task.description} · {task.status}
            <small><time>{timestamp(task.finishedAt || task.startedAt)}</time></small></p>)}
        </details>}
      </Panel>
      <Panel title="Maintenance">
        <div className="ops-form">
          <div><h3>Password resets</h3><small>{num(resets.active)} active · {num(resets.usedOrExpired)} expired or used</small></div>
          <button disabled={busy || !resets.usedOrExpired} onClick={() => run(
             () => api.purgeExpiredPasswordResets(),
            ({ deleted }) => 'Deleted ' + num(deleted) + ' password reset records.',
            'Permanently delete expired and already-used reset codes? Active codes will remain valid.'
          )}>Purge expired password resets ({num(resets.usedOrExpired)})</button>
          <div><h3>Response Lab</h3><small>Release generation leases past their expiry.</small></div>
          <ReleaseTrials count={activity.responseLab.staleGenerating} {...actions} />
          <div><h3>Diagnostics</h3><small>Includes operational metrics, session metadata, client identifiers and recent sanitized logs. Store securely.</small></div>
          <button disabled={busy} onClick={download}>Download full diagnostics snapshot</button>
        </div>
      </Panel>
    </div>
    <Panel title="Runtime settings">
      {!ops.runtimeSettings.length ? <p className="ops-empty">No persisted overrides.</p> :
        <Table label="Runtime settings" columns={['Key', 'Updated', 'Safe preview', 'Action']}>
          {ops.runtimeSettings.map(s => <tr key={s.key}>
            <td><code>{s.key}</code></td><td><time>{timestamp(s.updated_at)}</time></td><td className="ops-detail">{s.preview}</td>
            <td>{s.key === 'colab_glm_endpoint'
              ? <button className="ops-danger" disabled={busy} onClick={() => run(async () => {
                  const result = await api.deleteRuntimeSetting(s.key);
                  clearProbes();
                  return result;
                }, 'Setting deleted.', 'Remove the saved GLM endpoint? Any environment endpoint will take over.')}>Delete</button>
              : 'Read only'}</td>
          </tr>)}
        </Table>}
    </Panel>
    <Panel title="Table row counts" actions={<span>{num(Object.keys(ops.tableCounts).length)} tables</span>}>
      <dl className="ops-counts">{Object.entries(ops.tableCounts).map(([table, count]) =>
        <div key={table}><dt>{table}</dt><dd>{num(count)}</dd></div>)}</dl>
    </Panel>
    <div className="ops-split">
      <Panel title="Applied migrations">
        {ops.migrations.length ? <Table label="Applied migrations" columns={['Name', 'Applied']}>
          {ops.migrations.map(m => <tr key={m.name}><td><code>{m.name}</code></td><td><time>{timestamp(m.applied_at)}</time></td></tr>)}
        </Table> : <p className="ops-empty">No recorded migrations.</p>}
      </Panel>
      <Panel title="Memory and media">
        <dl className="ops-list">
          {Object.entries(activity.characterMemoriesByVisibility).map(([name, count]) =>
            <div key={name}><dt>Character · {name}</dt><dd>{num(count)}</dd></div>)}
          <div><dt>Story memories</dt><dd>{num(activity.storyMemories)}</dd></div>
          <div><dt>Media assets</dt><dd>{num(activity.media.count)}</dd></div>
          <div><dt>Database media</dt><dd>{bytes(activity.media.totalBytes)}</dd></div>
        </dl>
      </Panel>
    </div>
  </>;
}
