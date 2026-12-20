import Link from 'next/link';
import { characterChatHref, storyLobbyHref } from '@/lib/routes';
import type { AdminOperations, AdminProbe, AdminProbes, AdminProvider } from '@/types/api';
import { bytes, latency, num, Panel, Status, Table, timestamp } from './ui';

const providerLabels: Record<AdminProvider, string> = {
  gemini: 'Gemini', cloud_oss: 'Cloud OSS', colab_glm: 'Colab GLM', modal_gemma: 'Modal Gemma', ollama: 'Ollama',
};

function Metrics({ ops }: { ops: AdminOperations }) {
  const { activity, tableCounts: counts, logStats } = ops;
  const { last24h: day, last7d: week } = activity;
  const metrics = [
    ['Users', counts.users, day.newUsers, week.newUsers],
    ['Sessions', counts.chat_sessions, day.activeSessions, week.activeSessions],
    ['Messages', counts.chat_messages, day.newMessages, week.newMessages],
    ['Characters', counts.characters, day.newCharacters, week.newCharacters],
    ['Stories', counts.stories, day.newStories, week.newStories],
  ] as const;
  return <dl className="ops-metrics">
    {metrics.map(([label, total, daily, weekly]) => <div key={label}>
      <dt>{label}</dt><dd>{num(total)}</dd>
      <dd>{label === 'Sessions' ? 'Active ' : '+'}{num(daily)} / 24h<br />{label === 'Sessions' ? 'Active ' : '+'}{num(weekly)} / 7d</dd>
    </div>)}
    <div><dt>HTTP errors</dt><dd data-tone={logStats.http5xx ? 'bad' : undefined}>{num(logStats.http4xx + logStats.http5xx)}</dd>
      <dd>{num(logStats.http4xx)} 4xx · {num(logStats.http5xx)} 5xx<br />{num(logStats.warnCount)} log warnings</dd></div>
    <div><dt>Memories</dt><dd>{num(counts.character_memories + activity.storyMemories)}</dd>
      <dd>{num(activity.characterMemoriesByVisibility.quarantined)} quarantined<br />{num(activity.storyMemories)} story</dd></div>
    <div><dt>Media</dt><dd>{bytes(activity.media.totalBytes)}</dd><dd>{num(activity.media.count)} assets<br />Database</dd></div>
  </dl>;
}

function Dependency({ name, configured, detail, result }: {
  name: string; configured: boolean; detail?: string; result?: AdminProbe;
}) {
  const measured = result?.ok != null;
  return <tr>
    <td>{name}<small>{detail}</small></td>
    <td>{measured
      ? <Status tone={result.ok ? 'ok' : 'bad'}>{result.ok ? 'Online' : 'Failed'}</Status>
      : <Status tone="neutral">{configured ? 'Configured' : 'Not set'}</Status>}
      {result?.error && <small data-tone="bad">{result.error}</small>}</td>
    <td className="ops-number">{latency(result?.latencyMs ?? null)}</td>
  </tr>;
}

function Bars({ title, values }: { title: string; values: Record<string, number> }) {
  const total = Object.values(values).reduce((a, b) => a + b, 0);
  return <div className="ops-bars">
    <h3>{title}</h3>
    {!total ? <small>No activity recorded.</small> : Object.entries(values).map(([name, value]) =>
      <div key={name}>
        <span>{name || 'Unknown'}</span>
        <progress aria-label={name} max={total} value={value} />
        <b>{num(value)}</b><small>{Math.round(value / total * 100)}%</small>
      </div>
    )}
  </div>;
}

export function CommandCenter({ ops, probes, probe, busy }: {
  ops: AdminOperations; probes?: AdminProbes; probe: () => void; busy: boolean;
}) {
  const { activity, integrations: services, providers, database } = ops;
  const failed = ops.readiness.filter(c => c.status === 'fail').length;
  return <>
    <Metrics ops={ops} />
    <div className="ops-split">
      <Panel title="Service health" actions={<button disabled={busy} onClick={probe}>Probe All Services</button>}>
        <p className="ops-caption">{probes ? 'Last probe · ' + timestamp(probes.checkedAt) : 'Database pinged on refresh. Probe to check GLM, memory and Ollama.'}</p>
        <Table columns={['Dependency', 'Status', 'Latency']} label="Service health">
          <Dependency name={database.engineName} configured result={database} />
          {(Object.keys(providerLabels) as AdminProvider[]).map(key => {
            const p = providers[key];
            return <Dependency key={key} name={providerLabels[key]} configured={p.configured}
              detail={[key === 'cloud_oss' && providers.cloud_oss.preset, p.model, p.host].filter(Boolean).join(' · ')}
              result={key === 'colab_glm' || key === 'ollama' ? probes?.[key] : undefined} />;
          })}
          <Dependency name="Python Memory Service" configured={services.memory.configured} detail={services.memory.url} result={probes?.memory} />
          <Dependency name="Cloudflare R2" configured={services.r2.configured} detail={services.r2.configured ? [services.r2.bucket, services.r2.publicUrl].filter(Boolean).join(' · ') : 'Database fallback'} />
          <Dependency name="Fish Audio Voice" configured={services.fishAudio.configured} detail={services.fishAudio.model} />
          <Dependency name="Google OAuth" configured={services.google.configured} />
          <Dependency name="Facebook OAuth" configured={services.facebook.configured} />
          <Dependency name="Email / SMTP" configured={services.email.configured} />
          <Dependency name="Arize AX tracing" configured={services.arize.enabled} detail={services.arize.projectName + ' · ' + services.arize.endpoint} />
        </Table>
      </Panel>
      <div className="ops-stack">
        <Panel title="Activity" actions={<span><b>{num(activity.sessionsByMode.character)}</b> character · <b>{num(activity.sessionsByMode.story)}</b> story sessions</span>}>
          <Bars title="Mode" values={activity.sessionsByMode} />
          <Bars title="Provider" values={activity.sessionsByProvider} />
          <div className="ops-rank">
            <div><h3>Characters · 7d</h3>{activity.topCharacters.map(c =>
              <div key={c.id}><span>{c.name}</span><b>{num(c.messageCount)}</b></div>
            )}{!activity.topCharacters.length && <small>No active characters</small>}</div>
            <div><h3>Stories · 7d</h3>{activity.topStories.map(s =>
              <div key={s.id}><span>{s.title}</span><b>{num(s.messageCount)}</b></div>
            )}{!activity.topStories.length && <small>No active stories</small>}</div>
          </div>
          <p className="ops-caption">Ranked by messages in the last 7 days.</p>
        </Panel>
        <Panel title="Readiness" actions={<span data-tone={failed ? 'warn' : undefined}>{failed} to review</span>}>
          <ul className="ops-checks">
            {[...ops.readiness].sort((a, b) => a.status.localeCompare(b.status)).map(c =>
              <li key={c.id}><Status tone={c.status === 'pass' ? 'ok' : c.status === 'info' ? 'neutral' : c.severity === 'critical' ? 'bad' : 'warn'}>
                {c.status === 'fail' ? 'Review' : c.status}
              </Status><div><strong>{c.rule}</strong><small>{c.detail}</small></div></li>
            )}
          </ul>
        </Panel>
      </div>
    </div>
    <Panel title="Recent sessions" actions={<span>Metadata only · Open character or story</span>}>
      {!ops.recentSessions.length ? <p className="ops-empty">No sessions yet.</p> :
        <Table columns={['User', 'Character / Story', 'Mode', 'Provider', 'Messages', 'Stage / mood', 'Updated']} label="Recent sessions">
          {ops.recentSessions.map(s => {
            const href = s.storyId ? storyLobbyHref(s.storyId) : s.characterId ? characterChatHref(s.characterId) : '';
            const name = s.storyTitle || s.characterName || s.title;
            return <tr key={s.id}>
              <td>{s.username ? '@' + s.username : 'Guest'}</td>
              <td className="ops-detail">{href ? <Link prefetch={false} href={href}>{name} ↗</Link> : name}<small>{s.title}</small></td>
              <td>{s.mode}</td><td><code>{s.provider}</code></td><td className="ops-number">{num(s.messageCount)}</td>
              <td>{s.relationshipStage}<small>{s.relationshipMood}</small></td>
              <td><time>{timestamp(s.updatedAt)}</time></td>
            </tr>;
          })}
        </Table>}
    </Panel>
  </>;
}
