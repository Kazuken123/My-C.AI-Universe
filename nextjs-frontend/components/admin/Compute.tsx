import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import type { AdminOperations, UpdateGlmEndpointPayload } from '@/types/api';
import { latency, num, Panel, ReleaseTrials, Status, Table, timestamp, useResource, type Actions } from './ui';

const loadTunnel = () => api.getColabGlmStatus({ silent: true });

export function Compute({ ops, revision, clearProbes, ...actions }: Actions & {
  ops: AdminOperations; revision: number; clearProbes: () => void;
}) {
  const { busy, run } = actions;
  const { data: glm, feedback } = useResource(loadTunnel, revision);
  const [draft, setDraft] = useState<Partial<UpdateGlmEndpointPayload>>({});
  const lab = ops.activity.responseLab;
  const edited = Object.keys(draft).length > 0;
  const payload = {
    endpointUrl: draft.endpointUrl ?? glm?.endpointUrl ?? '',
    quantTier: draft.quantTier ?? glm?.quantTier ?? '3.05',
    maxContext: draft.maxContext ?? glm?.maxContext ?? 131072,
  };
  const disconnect = () => run(async () => {
    await api.clearColabGlmEndpoint();
    setDraft({});
    clearProbes();
  }, 'Saved tunnel removed. Environment configuration still applies.', 'Remove the saved GLM tunnel? Any environment endpoint will take over.');

  return <>
    <div className="ops-split">
      <Panel title="Colab G4 · GLM-5.3-Flash" actions={glm &&
        <Status tone={glm.online ? 'ok' : glm.configured ? 'bad' : 'neutral'}>{glm.status} · {latency(glm.latencyMs)}</Status>}>
        {feedback}
        {glm && <form className="ops-form" onSubmit={event => {
          event.preventDefault();
          void run(async () => {
            await api.updateColabGlmEndpoint({ ...payload, endpointUrl: payload.endpointUrl.trim() });
            setDraft({});
            clearProbes();
          }, 'Tunnel saved. Check connection status above.');
        }}>
          <div><strong>{glm.modelName}</strong><small>{glm.source || 'No endpoint'} · Checked {timestamp(glm.checkedAt)}</small>
            <small>Webhook secret {ops.providers.colab_glm.webhookConfigured ? 'set' : 'missing'}</small>
            {glm.error && <p data-tone="bad">{glm.error}</p>}
          </div>
          <label>Endpoint URL<input required type="url" value={payload.endpointUrl} placeholder="https://…trycloudflare.com"
            onChange={e => setDraft({ ...payload, endpointUrl: e.target.value })} /></label>
          <div className="ops-fields">
            <label>Quant tier<input required value={payload.quantTier} maxLength={24}
              onChange={e => setDraft({ ...payload, quantTier: e.target.value })} /></label>
            <label>Context tokens<input required type="number" min={1024} max={1048576} value={payload.maxContext || ''}
              onChange={e => setDraft({ ...payload, maxContext: Number(e.target.value) })} /></label>
          </div>
          {edited && <small>Save to test the new endpoint. Auto-refresh keeps your edits.</small>}
          <div className="ops-actions">
            <button className="ops-primary" disabled={busy}>Save</button>
            <button type="button" disabled={busy || !glm.configured || edited} onClick={() => run(
              () => api.getColabGlmStatus({ force: true }), 'Connection checked.'
            )}>Test Connection</button>
            <button type="button" disabled={busy || !glm.configured || glm.source === 'env'}
              className="ops-danger" onClick={disconnect}>Disconnect</button>
            {edited && <button type="button" onClick={() => setDraft({})}>Reset form</button>}
          </div>
        </form>}
      </Panel>
      <Panel title="Response Lab" actions={<Link href="/response-lab">Open lab ↗</Link>}>
        <dl className="ops-list">
          <div><dt>Labs</dt><dd>{num(lab.count)}</dd></div>
          <div><dt>Ready</dt><dd>{num(lab.trialsByStatus.ready)}</dd></div>
          <div><dt>Generating</dt><dd>{num(lab.trialsByStatus.generating)}</dd></div>
          <div><dt>Interrupted</dt><dd>{num(lab.trialsByStatus.interrupted)}</dd></div>
          <div><dt>Reviewed batches</dt><dd>{num(lab.reviewedBatches)}</dd></div>
        </dl>
        <div className="ops-tools"><ReleaseTrials count={lab.staleGenerating} {...actions} /></div>
      </Panel>
    </div>
    <Panel title="Stage routing" actions={<span>Admin defaults · before session choices</span>}>
      <Table label="AI stages" columns={['Stage', 'Provider', 'Model', 'Timeout', 'Source']}>
        {ops.stageRoutes.map(route => <tr key={route.stage}>
          <td><code>{route.stage}</code></td>
          <td>{route.provider}{!route.configured && <small data-tone="warn">Check configuration</small>}</td>
          <td className="ops-detail">{route.model || '—'}</td><td className="ops-number">{latency(route.timeout)}</td>
          <td>{route.overridden ? 'Environment override' : 'Default'}</td>
        </tr>)}
      </Table>
    </Panel>
    <Panel title="AI gateway" actions={<span>Since {timestamp(ops.logStats.startedAt)}</span>}>
      <Table label="Provider attempts" columns={['Provider', 'Calls', 'Success', 'Failed', 'Avg latency', 'Fallbacks', 'Last success', 'Last error']}>
        {Object.entries(ops.aiTelemetry).map(([name, p]) => <tr key={name}>
          <td><code>{name}</code></td><td className="ops-number">{num(p.totalCalls)}</td>
          <td className="ops-number">{p.totalCalls ? (100 * p.successes / p.totalCalls).toFixed(1) + '%' : '—'}</td>
          <td className="ops-number">{num(p.failures)}</td>
          <td className="ops-number">{p.totalCalls ? latency(p.avgLatencyMs) : '—'}</td>
          <td className="ops-number">{num(p.fallbackTriggers)}</td><td><time>{timestamp(p.lastSuccessAt)}</time></td>
          <td className="ops-detail">{p.lastError || '—'}{p.lastErrorAt && <small><time>{timestamp(p.lastErrorAt)}</time></small>}</td>
        </tr>)}
      </Table>
    </Panel>
  </>;
}
