'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { resolveAvatarUrl } from '@/lib/character-utils';
import { characterChatHref, storyLobbyHref } from '@/lib/routes';
import type { AdminCharacter, AdminMemory, AdminStory } from '@/types/api';
import { Panel, formatDate, num, type Actions } from './ui';

type ModerationProps = Actions & {
  characters: AdminCharacter[];
  stories: AdminStory[];
  memories: AdminMemory[];
  quarantinedCount: number;
};

function Characters({ characters, run, busy }: Actions & { characters: AdminCharacter[] }) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('interactions');
  const query = search.trim().toLowerCase();
  const rows = characters.filter(character =>
    !query || [character.name, character.tagline, character.creator, ...character.categories]
      .some(value => value?.toLowerCase().includes(query))
  ).sort((a, b) => {
    if (sort === 'newest') return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (sort === 'likes') return b.likes - a.likes;
    return b.interactions - a.interactions;
  });

  return (
    <Panel title="Characters" actions={<span role="status">{num(rows.length)} of {num(characters.length)}</span>}>
      <div className="ops-tools">
        <input
          type="search" aria-label="Search characters" placeholder="Name, tagline, creator or category"
          value={search} onChange={event => setSearch(event.target.value)}
        />
        <select aria-label="Sort characters" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="interactions">Interactions</option>
          <option value="likes">Likes</option>
          <option value="newest">Newest</option>
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="ops-empty">{characters.length ? 'No characters match this search.' : 'No characters to review.'}</p>
      ) : (
        <div className="ops-scroll" role="region" aria-label="Character moderation" tabIndex={0}>
          <table aria-label="Characters">
            <thead>
              <tr>
                <th scope="col">Character</th>
                <th scope="col">Creator</th>
                <th scope="col">Categories</th>
                <th scope="col">Voice model</th>
                <th scope="col" className="ops-number">Interactions</th>
                <th scope="col" className="ops-number">Likes</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(character => (
                <tr key={character.id}>
                  <td>
                    <div className="ops-identity">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        key={character.avatar} className="ops-avatar" width={36} height={36}
                        loading="lazy" alt="" referrerPolicy="no-referrer"
                        src={resolveAvatarUrl(character.avatar, character.name)}
                        onError={event => { event.currentTarget.hidden = true; }}
                      />
                      <div className="ops-detail">
                        <strong>{character.name}</strong>
                        {character.tagline && <small>{character.tagline}</small>}
                      </div>
                    </div>
                  </td>
                  <td>{character.creator || '—'}</td>
                  <td className="ops-detail">{character.categories.join(', ') || '—'}</td>
                  <td className="ops-detail">{character.voiceModel || '—'}</td>
                  <td className="ops-number">{num(character.interactions)}</td>
                  <td className="ops-number">{num(character.likes)}</td>
                  <td>
                    <div className="ops-actions">
                      <Link href={characterChatHref(character.id)} prefetch={false} aria-label={`Open chat with ${character.name}`}>Open</Link>
                      <button
                        type="button" className="ops-danger" disabled={busy}
                        aria-label={`Delete character ${character.name}`}
                        onClick={() => run(
                          () => api.deleteAdminCharacter(character.id),
                          `Deleted character “${character.name}”.`,
                          `Permanently delete the character “${character.name}”? This cannot be undone.`
                        )}
                      >Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Stories({ stories, run, busy }: Actions & { stories: AdminStory[] }) {
  const [search, setSearch] = useState('');
  const [visibility, setVisibility] = useState('');
  const [origin, setOrigin] = useState('');
  const query = search.trim().toLowerCase();
  const rows = stories.filter(story =>
    (!visibility || visibility === story.visibility) &&
    (!origin || origin === story.originType) &&
    (!query || [story.title, story.tagline, story.creator].some(value => value?.toLowerCase().includes(query)))
  );

  return (
    <Panel title="Stories" actions={<span role="status">{num(rows.length)} of {num(stories.length)}</span>}>
      <div className="ops-tools">
        <input
          type="search" aria-label="Search stories" placeholder="Title, tagline or creator"
          value={search} onChange={event => setSearch(event.target.value)}
        />
        <select aria-label="Story visibility" value={visibility} onChange={event => setVisibility(event.target.value)}>
          <option value="">All visibility</option>
          <option value="public">Public</option>
          <option value="draft">Draft</option>
        </select>
        <select aria-label="Story origin" value={origin} onChange={event => setOrigin(event.target.value)}>
          <option value="">All origins</option>
          <option value="wiki">Wiki</option>
          <option value="original">Original</option>
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="ops-empty">{stories.length ? 'No stories match these filters.' : 'No stories to review.'}</p>
      ) : (
        <div className="ops-scroll" role="region" aria-label="Story moderation" tabIndex={0}>
          <table aria-label="Stories">
            <thead>
              <tr>
                <th scope="col">Story</th>
                <th scope="col">Visibility</th>
                <th scope="col">Origin</th>
                <th scope="col" className="ops-number">Cast</th>
                <th scope="col" className="ops-number">Lorebook entries</th>
                <th scope="col" className="ops-number">Sessions</th>
                <th scope="col" className="ops-number">Likes</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(story => {
                const published = story.visibility === 'public';
                const action = published ? 'Unpublish' : 'Publish';
                return (
                  <tr key={story.id}>
                    <td className="ops-detail">
                      <strong>{story.title}</strong>
                      <small>{[story.creator, story.tagline].filter(Boolean).join(' · ')}</small>
                    </td>
                    <td>
                      <span className="ops-badge" data-tone={published ? 'accent' : undefined}>
                        {published ? 'Public' : 'Draft'}
                      </span>
                    </td>
                    <td>{story.originType === 'wiki' ? 'Wiki' : 'Original'}</td>
                    <td className="ops-number">{num(story.castCount)}</td>
                    <td className="ops-number">{num(story.lorebookCount)}</td>
                    <td className="ops-number">{num(story.sessionCount)}</td>
                    <td className="ops-number">{num(story.likes)}</td>
                    <td>
                      <div className="ops-actions">
                        <Link href={storyLobbyHref(story.id)} prefetch={false} aria-label={`Open story ${story.title}`}>Open</Link>
                        <button
                          type="button" disabled={busy} aria-label={`${action} ${story.title}`}
                          onClick={() => run(
                            () => api.updateStoryVisibility(story.id, published ? 'draft' : 'public'),
                            `“${story.title}” is now ${published ? 'a draft' : 'public'}.`,
                            published ? `Move “${story.title}” back to drafts?` : `Publish “${story.title}” for everyone to see?`
                          )}
                        >{action}</button>
                        <button
                          type="button" className="ops-danger" disabled={busy} aria-label={`Delete story ${story.title}`}
                          onClick={() => run(
                            () => api.deleteAdminStory(story.id),
                            `Deleted story “${story.title}”.`,
                            `Permanently delete the story “${story.title}”? This cannot be undone.`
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

function Memories({ memories, quarantinedCount, run, busy }: Actions & Pick<ModerationProps, 'memories' | 'quarantinedCount'>) {
  return (
    <Panel title="Quarantined memories" actions={<span role="status">{num(memories.length)} of {num(quarantinedCount)}</span>}>
      {memories.length === 0 ? (
        <p className="ops-empty">{quarantinedCount ? 'No memory details available.' : 'No memories awaiting review.'}</p>
      ) : (
        <div className="ops-scroll" role="region" aria-label="Memory review" tabIndex={0}>
          <table aria-label="Quarantined memories">
            <thead>
              <tr>
                <th scope="col">Character</th>
                <th scope="col">Content</th>
                <th scope="col">Source</th>
                <th scope="col">Session</th>
                <th scope="col">Created</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {memories.map(memory => {
                const character = memory.characterName || 'Unknown character';
                const preview = memory.content.length > 120 ? `${memory.content.slice(0, 120)}…` : memory.content;
                return (
                  <tr key={memory.id}>
                    <td className="ops-detail"><strong>{character}</strong></td>
                    <td className="ops-detail">
                      <details>
                        <summary aria-label={`Inspect memory for ${character}`}>Inspect memory</summary>
                        <p dir="auto">{memory.content}</p>
                      </details>
                    </td>
                    <td>{memory.source || '—'}</td>
                    <td className="ops-detail">{memory.sessionId || '—'}</td>
                    <td className="ops-date">{formatDate(memory.createdAt)}</td>
                    <td>
                      <div className="ops-actions">
                        <button
                          type="button" disabled={busy || !memory.canPromoteToSession}
                          aria-label={`Promote memory for ${character} to session`}
                          onClick={() => run(
                            () => api.updateMemoryVisibility(memory.id, 'session'),
                            `Restored the memory for ${character} to its session.`,
                            `Restore this memory for ${character} to its original session only? “${preview}”`
                          )}
                        >To Session</button>
                        <button
                          type="button" disabled={busy} aria-label={`Promote memory for ${character} to global`}
                          onClick={() => run(
                            () => api.updateMemoryVisibility(memory.id, 'global'),
                            `Made the memory for ${character} global.`,
                            `Make this memory public? This detaches it from any session and shares it with all users of ${character}. “${preview}”`
                          )}
                        >To Global</button>
                        <button
                          type="button" className="ops-danger" disabled={busy} aria-label={`Delete memory for ${character}`}
                          onClick={() => run(
                            () => api.deleteAdminMemory(memory.id),
                            `Deleted the quarantined memory for ${character}.`,
                            `Permanently delete this memory for ${character}? This cannot be undone. “${preview}”`
                          )}
                        >Delete</button>
                      </div>
                      {!memory.canPromoteToSession && <small>No eligible session</small>}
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

export function Moderation({ characters, stories, memories, quarantinedCount, run, busy }: ModerationProps) {
  const [section, setSection] = useState<'characters' | 'stories' | 'memories'>('characters');
  return (
    <div className="ops-stack">
      <div className="ops-subnav" role="group" aria-label="Content type">
        <button type="button" aria-pressed={section === 'characters'} onClick={() => setSection('characters')}>Characters</button>
        <button type="button" aria-pressed={section === 'stories'} onClick={() => setSection('stories')}>Stories</button>
        <button type="button" aria-pressed={section === 'memories'} onClick={() => setSection('memories')}>
          Quarantined Memories <span className="ops-badge">{num(quarantinedCount)}</span>
        </button>
      </div>
      {section === 'characters' && <Characters characters={characters} run={run} busy={busy} />}
      {section === 'stories' && <Stories stories={stories} run={run} busy={busy} />}
      {section === 'memories' && <Memories memories={memories} quarantinedCount={quarantinedCount} run={run} busy={busy} />}
    </div>
  );
}
