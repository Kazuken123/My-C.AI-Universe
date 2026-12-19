'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import type { AdminUser } from '@/types/api';
import { Panel, formatDate, num, type Actions } from './ui';

type UsersProps = Actions & { users: AdminUser[]; currentUserId: string };

function compareUsers(a: AdminUser, b: AdminUser, sort: string) {
  switch (sort) {
    case 'name': return (a.displayName || a.username).localeCompare(b.displayName || b.username);
    case 'sessions': return b.sessionCount - a.sessionCount;
    case 'characters': return b.characterCount - a.characterCount;
    case 'stories': return b.storyCount - a.storyCount;
    case 'oldest': return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    default: return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  }
}

export function Users({ users, currentUserId, run, busy }: UsersProps) {
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [provider, setProvider] = useState('');
  const [sort, setSort] = useState('newest');
  const query = search.trim().toLowerCase();
  const adminCount = users.filter(user => user.role === 'admin').length;
  const rows = users.filter(user =>
    (!role || role === user.role) &&
    (!provider || provider === user.authProvider?.toLowerCase()) &&
    (!query || [user.displayName, `@${user.username}`, user.email].some(value => value?.toLowerCase().includes(query)))
  ).sort((a, b) => compareUsers(a, b, sort));

  return (
    <Panel title="User directory" actions={<span role="status">{num(rows.length)} of {num(users.length)} users</span>}>
      <div className="ops-tools">
        <input
          type="search" aria-label="Search users" placeholder="Name, @username or email"
          value={search} onChange={event => setSearch(event.target.value)}
        />
        <select aria-label="Role" value={role} onChange={event => setRole(event.target.value)}>
          <option value="">All roles</option>
          <option value="admin">Admins</option>
          <option value="user">Standard</option>
        </select>
        <select aria-label="Auth provider" value={provider} onChange={event => setProvider(event.target.value)}>
          <option value="">All providers</option>
          <option value="local">Local</option>
          <option value="google">Google</option>
          <option value="facebook">Facebook</option>
        </select>
        <select aria-label="Sort users" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A–Z</option>
          <option value="sessions">Most sessions</option>
          <option value="characters">Most characters</option>
          <option value="stories">Most stories</option>
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="ops-empty">{users.length ? 'No users match these filters.' : 'No users found.'}</p>
      ) : (
        <div className="ops-scroll" role="region" aria-label="User accounts" tabIndex={0}>
          <table aria-label="Users and access levels">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Email</th>
                <th scope="col">Auth</th>
                <th scope="col">Role</th>
                <th scope="col" className="ops-number">Sessions</th>
                <th scope="col" className="ops-number">Chars</th>
                <th scope="col" className="ops-number">Stories</th>
                <th scope="col">Joined</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(user => {
                const admin = user.role === 'admin';
                const self = user.id === currentUserId;
                const lastAdmin = admin && adminCount <= 1;
                const protectedAccount = self || lastAdmin;
                const handle = `@${user.username}`;
                const roleAction = admin ? 'Demote' : 'Promote';
                const auth = user.authProvider || '';
                return (
                  <tr key={user.id}>
                    <td className="ops-detail">
                      <strong>{user.displayName || user.username}</strong>
                      <small>{handle}{self && ' · You'}</small>
                    </td>
                    <td className="ops-detail">{user.email || '—'}</td>
                    <td>{auth ? auth[0].toUpperCase() + auth.slice(1) : '—'}</td>
                    <td>
                      <span className="ops-badge" data-tone={admin ? 'accent' : undefined}>{admin ? 'Admin' : 'Standard'}</span>
                      {lastAdmin && <small>Last admin</small>}
                    </td>
                    <td className="ops-number">{num(user.sessionCount)}</td>
                    <td className="ops-number">{num(user.characterCount)}</td>
                    <td className="ops-number">{num(user.storyCount)}</td>
                    <td className="ops-date">{formatDate(user.createdAt)}</td>
                    <td>
                      <div className="ops-actions">
                        <button
                          type="button" disabled={busy || protectedAccount} aria-label={`${roleAction} ${handle}`}
                          onClick={() => run(
                            () => api.updateUserRole(user.id, admin ? 'user' : 'admin'),
                            `${handle} now has ${admin ? 'standard' : 'administrator'} access.`,
                            admin ? `Demote ${handle} to a standard user?` : `Give ${handle} full administrator access?`
                          )}
                        >{roleAction}</button>
                        <button
                          type="button" disabled={busy} aria-label={`Unblock rate limits for ${handle}`}
                          onClick={() => run(
                            () => api.unblockClient(`user:${user.id}`, 'all'),
                            ({ removed }) => removed ? `Unblocked ${handle}.` : `No active rate limits found for ${handle}.`
                          )}
                        >Unblock</button>
                        <button
                          type="button" className="ops-danger" disabled={busy || protectedAccount}
                          aria-label={`Delete ${handle}`}
                          onClick={() => run(
                            () => api.deleteAdminUser(user.id),
                            `Deleted ${handle}.`,
                            `Permanently delete ${handle} and their story drafts? Their characters and published stories will be anonymized. This cannot be undone.`
                          )}
                        >Delete</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
