'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ShieldAlert,
  ShieldCheck,
  RefreshCw,
  Home,
  Users,
  Drama,
  Cpu,
  Zap,
  Unplug,
  Save,
  Gauge,
} from 'lucide-react';
import '@/app/admin.css';
import { api } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import { Tabs, TabList, Tab, TabPanel } from '@/components/ui/tabs';
import { FormField } from '@/components/ui/form-field';
import type { AdminOverviewResponse, GlmEndpointStatus } from '@/types/api';
import type { User } from '@/types/auth';
import type { Character } from '@/types/character';

export default function AdminPage() {
  const { user, loading: authLoading } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [activeTab, setActiveTab] = useState<'security' | 'users' | 'characters' | 'system'>('security');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [glmStatus, setGlmStatus] = useState<GlmEndpointStatus | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [charSearch, setCharSearch] = useState('');
  const [endpointInput, setEndpointInput] = useState('');
  const [quantInput, setQuantInput] = useState('3.05');
  const [contextInput, setContextInput] = useState('131072');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadGlm = useCallback(async (force = false) => {
    try {
      const status = await api.getColabGlmStatus({ force, silent: !force });
      setGlmStatus(status);
      if (status.endpointUrl) setEndpointInput(status.endpointUrl);
      if (status.quantTier) setQuantInput(status.quantTier);
      if (status.maxContext) setContextInput(String(status.maxContext));
    } catch (err: unknown) {
      if (force) {
        setStatusMessage(err instanceof Error ? err.message : 'Failed to probe Colab GLM endpoint');
      }
    }
  }, []);

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setRefreshing(true);
    try {
      const [ov, usersRes, charsRes] = await Promise.all([
        api.getAdminOverview(),
        api.getAdminUsers(),
        api.getAdminCharacters(),
      ]);
      setOverview(ov);
      setUsers(Array.isArray(usersRes) ? usersRes : []);
      setCharacters(Array.isArray(charsRes) ? charsRes : []);
      await loadGlm(false);
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to load admin telemetry');
    } finally {
      setRefreshing(false);
    }
  }, [isAdmin, loadGlm]);

  useEffect(() => {
    if (!authLoading && isAdmin) {
      loadAll();
    }
  }, [authLoading, isAdmin, loadAll]);

  const handleSaveGlm = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    try {
      const res = await api.updateColabGlmEndpoint({
        endpointUrl: endpointInput.trim(),
        quantTier: quantInput.trim() || '3.05',
        maxContext: Number(contextInput) || 131072,
      });
      setGlmStatus(res);
      setStatusMessage('Colab GLM endpoint saved and verified.');
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save Colab GLM endpoint');
    }
  };

  const handleClearGlm = async () => {
    setStatusMessage(null);
    try {
      const res = await api.clearColabGlmEndpoint();
      setGlmStatus(res);
      setEndpointInput('');
      setStatusMessage('Colab GLM endpoint disconnected.');
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to clear Colab GLM endpoint');
    }
  };

  const handleToggleRole = async (targetUser: User) => {
    const nextRole = targetUser.role === 'admin' ? 'user' : 'admin';
    try {
      await api.updateUserRole(targetUser.id, nextRole);
      setStatusMessage(`Updated @${targetUser.username} role to ${nextRole}.`);
      await loadAll();
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Role update failed');
    }
  };

  const handleDeleteUser = async (targetUser: User) => {
    if (!window.confirm(`Delete user @${targetUser.username}?`)) return;
    try {
      await api.deleteAdminUser(targetUser.id);
      setStatusMessage(`Deleted @${targetUser.username}.`);
      await loadAll();
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'User deletion failed');
    }
  };

  const handleDeleteCharacter = async (char: Character) => {
    if (!window.confirm(`Moderate and delete character "${char.name}"?`)) return;
    try {
      await api.deleteAdminCharacter(char.id);
      setStatusMessage(`Deleted character "${char.name}".`);
      await loadAll();
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Character deletion failed');
    }
  };

  const handleUnblock = async (key: string, limiter: string) => {
    try {
      await api.unblockClient(key, limiter);
      setStatusMessage(`Unblocked ${key}.`);
      await loadAll();
    } catch (err: unknown) {
      setStatusMessage(err instanceof Error ? err.message : 'Unblock failed');
    }
  };

  if (authLoading) {
    return (
      <div className="admin-layout">
        <div className="admin-container">
          <p className="hint" role="status">Verifying administrator session...</p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="admin-layout">
        <div className="admin-container">
          <div className="admin-denied-card">
            <ShieldAlert className="admin-denied-icon" size="1em" strokeWidth={1.6} aria-hidden="true" />
            <h1 className="admin-denied-title">Restricted Admin Area</h1>
            <p className="admin-denied-text">
              Access to the Security Operations Center &amp; Colab G4 Engine Controls requires an authenticated administrator account.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
              <Link href="/auth?return=/admin" className="btn-island">
                <span>Sign In as Administrator</span>
              </Link>
              <Link href="/" className="btn-secondary">
                Return Home
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const rGlobal = overview?.rateLimiters?.global;
  const rAuth = overview?.rateLimiters?.auth;
  const rAi = overview?.rateLimiters?.sensitiveAi;
  const allThrottled = [
    ...(rAuth?.throttled || []).map((t) => ({ ...t, limiter: 'auth' })),
    ...(rAi?.throttled || []).map((t) => ({ ...t, limiter: 'sensitiveAi' })),
    ...(rGlobal?.throttled || []).map((t) => ({ ...t, limiter: 'global' })),
  ];

  const filteredUsers = users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    return !q || u.username.toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q);
  });

  const filteredChars = characters.filter((c) => {
    const q = charSearch.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || (c.tagline || '').toLowerCase().includes(q) || (c.creator || '').toLowerCase().includes(q);
  });

  return (
    <div className="admin-layout">
      <div className="admin-container">
        <header className="admin-header">
          <div className="admin-header-left">
            <div className="admin-shield-icon">
              <ShieldCheck size="1em" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <div className="admin-title-wrap">
              <h1>Workspace operations</h1>
              <p className="admin-subtitle">Monitor traffic, accounts, Colab G4 GLM-5.3-Flash, and content reports.</p>
            </div>
          </div>
          <div className="admin-header-actions">
            <button type="button" className="btn-admin-action" onClick={loadAll} disabled={refreshing}>
              <RefreshCw size="1em" strokeWidth={1.6} className={refreshing ? 'animate-spin' : undefined} aria-hidden="true" /> Refresh
            </button>
            <Link href="/" className="btn-admin-action">
              <Home size="1em" strokeWidth={1.6} aria-hidden="true" /> Universe Home
            </Link>
          </div>
        </header>

        {statusMessage && (
          <div className="admin-section" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }} role="status">
            {statusMessage}
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab} idPrefix="admin-soc">
          <TabList className="admin-tabs" aria-label="Admin sections">
            <Tab value="security" className={`admin-tab-btn ${activeTab === 'security' ? 'active' : ''}`}>
              <ShieldCheck size="1em" strokeWidth={1.6} aria-hidden="true" /> Security &amp; Colab G4
            </Tab>
            <Tab value="users" className={`admin-tab-btn ${activeTab === 'users' ? 'active' : ''}`}>
              <Users size="1em" strokeWidth={1.6} aria-hidden="true" /> Users &amp; Roles
            </Tab>
            <Tab value="characters" className={`admin-tab-btn ${activeTab === 'characters' ? 'active' : ''}`}>
              <Drama size="1em" strokeWidth={1.6} aria-hidden="true" /> Character Moderation
            </Tab>
            <Tab value="system" className={`admin-tab-btn ${activeTab === 'system' ? 'active' : ''}`}>
              <Cpu size="1em" strokeWidth={1.6} aria-hidden="true" /> System Telemetry
            </Tab>
          </TabList>

          <TabPanel as="section" value="security" className="admin-tab-content">
            <div className="admin-kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">Total Users</span>
                <span className="kpi-value">{overview?.counts.totalUsers ?? '--'}</span>
                <span className="kpi-sub">{overview ? `${overview.counts.admins} Admins, ${overview.counts.standardUsers} Users` : '--'}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Active Characters</span>
                <span className="kpi-value">{overview?.counts.characters ?? '--'}</span>
                <span className="kpi-sub">Roleplay entities</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Storyline Sessions</span>
                <span className="kpi-value">{overview?.counts.chatSessions ?? '--'}</span>
                <span className="kpi-sub">{overview ? `${overview.counts.chatMessages} total messages` : '--'}</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Database Engine</span>
                <span className="kpi-value" style={{ fontSize: '1.05rem', lineHeight: 1.5 }}>{overview?.telemetry.databaseEngine || '--'}</span>
                <span className="kpi-sub">Relational persistence</span>
              </div>
            </div>

            {/* Colab G4 GLM-5.3-Flash Control Card */}
            <div className="admin-section" style={{ marginBottom: '1.5rem' }}>
              <div className="admin-section-header" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <h3 className="admin-section-title" style={{ margin: 0 }}>
                    <Zap size="1em" strokeWidth={1.6} aria-hidden="true" /> Colab G4 · GLM-5.3-Flash Cloud Engine
                  </h3>
                  <span className={`badge-pill ${glmStatus?.online ? 'badge-pass' : 'badge-warn'}`}>
                    {glmStatus?.online
                      ? `● Online (${glmStatus.quantTier || '3.05'} bpw)`
                      : glmStatus?.configured
                        ? '○ Offline'
                        : '○ Unconfigured'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button type="button" className="btn-admin-action" onClick={() => loadGlm(true)}>
                    <RefreshCw size="1em" strokeWidth={1.6} aria-hidden="true" /> Test Connection
                  </button>
                  <button type="button" className="btn-admin-action btn-admin-danger" onClick={handleClearGlm}>
                    <Unplug size="1em" strokeWidth={1.6} aria-hidden="true" /> Disconnect / Clear
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', marginBottom: '0.9rem' }}>
                <div className="kpi-card" style={{ padding: '0.85rem' }}>
                  <span className="kpi-label">Active Endpoint</span>
                  <span style={{ fontSize: '0.82rem', fontFamily: 'monospace', wordBreak: 'break-all', color: '#fff' }}>
                    {glmStatus?.endpointUrl || 'Unconfigured'}
                  </span>
                  <span className="kpi-sub">Source: {glmStatus?.source || '--'}</span>
                </div>
                <div className="kpi-card" style={{ padding: '0.85rem' }}>
                  <span className="kpi-label">Model &amp; Quant</span>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#fff' }}>{glmStatus?.modelName || '--'}</span>
                  <span className="kpi-sub">
                    {glmStatus?.maxContext ? `Context: ${glmStatus.maxContext.toLocaleString()} tokens` : 'Context: --'}
                  </span>
                </div>
                <div className="kpi-card" style={{ padding: '0.85rem' }}>
                  <span className="kpi-label">Probe Telemetry</span>
                  <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#fff' }}>
                    {glmStatus?.latencyMs !== null && glmStatus?.latencyMs !== undefined ? `${glmStatus.latencyMs} ms` : '--'}
                  </span>
                  <span className="kpi-sub">{glmStatus?.error || (glmStatus?.online ? 'Healthy (/v1/models OK)' : 'Waiting for Colab registration')}</span>
                </div>
              </div>

              <form onSubmit={handleSaveGlm} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'flex-end' }}>
                <FormField label="Endpoint URL" style={{ flex: '2 1 260px' }}>
                  {({ id }) => (
                    <input
                      id={id}
                      type="url"
                      className="admin-search-input"
                      style={{ width: '100%' }}
                      placeholder="https://xxxx.trycloudflare.com"
                      value={endpointInput}
                      onChange={(e) => setEndpointInput(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Quantization" style={{ flex: '0 1 110px' }}>
                  {({ id }) => (
                    <input
                      id={id}
                      type="text"
                      className="admin-search-input"
                      style={{ width: '100%' }}
                      placeholder="3.05"
                      value={quantInput}
                      onChange={(e) => setQuantInput(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Context Length" style={{ flex: '0 1 130px' }}>
                  {({ id }) => (
                    <input
                      id={id}
                      type="number"
                      className="admin-search-input"
                      style={{ width: '100%' }}
                      placeholder="131072"
                      value={contextInput}
                      onChange={(e) => setContextInput(e.target.value)}
                    />
                  )}
                </FormField>
                <button type="submit" className="btn-admin-action btn-admin-success">
                  <Save size="1em" strokeWidth={1.6} aria-hidden="true" /> Save Endpoint
                </button>
              </form>
            </div>

            <div className="security-grid">
              {(overview?.securityChecklist || []).map((rule) => (
                <div key={rule.id} className={`sec-rule-card rule-${rule.severity || 'info'}`}>
                  <div className="sec-card-header">
                    <span className="sec-rule-num">RULE #{rule.id}</span>
                    <span className={`badge-pill ${rule.status === 'pass' ? 'badge-pass' : rule.status === 'info' ? 'badge-info' : 'badge-warn'}`}>
                      {rule.status === 'pass' ? 'Active Guard' : rule.status === 'info' ? 'Verified Safe' : 'Attention'}
                    </span>
                  </div>
                  <h3 className="sec-rule-title">{rule.rule}</h3>
                  <p className="sec-rule-desc">{rule.detail}</p>
                </div>
              ))}
            </div>

            <div className="admin-section">
              <div className="admin-section-header">
                <h3 className="admin-section-title">
                  <Gauge size="1em" strokeWidth={1.6} aria-hidden="true" /> Live Rate Limiter Sentinels &amp; Throttled Clients
                </h3>
              </div>
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Target Key</th>
                      <th>Sentinel</th>
                      <th>Hits</th>
                      <th>Max</th>
                      <th>Cooldown</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allThrottled.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-empty-state">No clients currently throttled.</td>
                      </tr>
                    ) : (
                      allThrottled.map((item) => (
                        <tr key={`${item.limiter}:${item.key}`}>
                          <td><code>{item.key}</code></td>
                          <td><span className="badge-pill badge-info">{item.limiter}</span></td>
                          <td>{item.count}</td>
                          <td>{item.maxRequests}</td>
                          <td>{item.retryAfterSeconds}s</td>
                          <td>
                            <button type="button" className="btn-admin-action btn-admin-success" onClick={() => handleUnblock(item.key, item.limiter)}>
                              Unblock
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </TabPanel>

          <TabPanel as="section" value="users" className="admin-tab-content">
            <div className="admin-section">
              <div className="admin-section-header">
                <h3 className="admin-section-title">Registered Users Directory</h3>
                <input
                  type="text"
                  aria-label="Search users by username or email"
                  className="admin-search-input"
                  placeholder="Search by username or email..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => {
                      const isSelf = u.id === user?.id;
                      return (
                        <tr key={u.id}>
                          <td>
                            <strong>{u.displayName || u.username}</strong>{' '}
                            <span style={{ opacity: 0.6 }}>@{u.username}</span>
                          </td>
                          <td>{u.email || 'N/A'}</td>
                          <td>
                            <span className={`badge-pill ${u.role === 'admin' ? 'badge-admin' : 'badge-user'}`}>
                              {u.role?.toUpperCase() || 'USER'}
                            </span>
                          </td>
                          <td>
                            {isSelf ? (
                              <span style={{ opacity: 0.5, fontSize: '0.78rem' }}>(Current User)</span>
                            ) : (
                              <div style={{ display: 'flex', gap: '0.4rem' }}>
                                <button type="button" className="btn-admin-action" onClick={() => handleToggleRole(u)}>
                                  {u.role === 'admin' ? 'Demote to User' : 'Make Admin'}
                                </button>
                                <button type="button" className="btn-admin-action btn-admin-danger" onClick={() => handleDeleteUser(u)}>
                                  Delete
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </TabPanel>

          <TabPanel as="section" value="characters" className="admin-tab-content">
            <div className="admin-section">
              <div className="admin-section-header">
                <h3 className="admin-section-title">Character Moderation</h3>
                <input
                  type="text"
                  aria-label="Search characters"
                  className="admin-search-input"
                  placeholder="Search characters..."
                  value={charSearch}
                  onChange={(e) => setCharSearch(e.target.value)}
                />
              </div>
              <div className="admin-table-container">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Character</th>
                      <th>Creator</th>
                      <th>Interactions</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredChars.map((c) => (
                      <tr key={c.id}>
                        <td><strong>{c.name}</strong></td>
                        <td><code>{c.creator || '@community'}</code></td>
                        <td>{c.interactions || 0}</td>
                        <td>
                          <button type="button" className="btn-admin-action btn-admin-danger" onClick={() => handleDeleteCharacter(c)}>
                            Moderate
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </TabPanel>

          <TabPanel as="section" value="system" className="admin-tab-content">
            <div className="admin-section">
              <h3 className="admin-section-title" style={{ marginBottom: '1rem' }}>
                Server Environment &amp; Runtime Metrics
              </h3>
              <pre style={{ background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '8px', padding: '1rem', fontSize: '0.78rem', fontFamily: 'monospace', color: '#34d399', overflowX: 'auto' }}>
                {JSON.stringify({ overview, glmStatus }, null, 2)}
              </pre>
            </div>
          </TabPanel>
        </Tabs>
      </div>
    </div>
  );
}
