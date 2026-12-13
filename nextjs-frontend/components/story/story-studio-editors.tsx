'use client';

import React, { useState, useEffect } from 'react';
import { X, Check } from 'lucide-react';
import type { Character } from '@/types/character';
import type { StoryCastMember, StoryLorebookEntry } from '@/types/story';
import { api } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import { FormField } from '@/components/ui/form-field';

export function safeStoryImgSrc(src?: string | null, fallback = '/favicon.svg'): string {
  const val = String(src || '').trim();
  if (!val) return fallback;
  if (/^(https?:\/\/|\/(?!\/)|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(val)) {
    return val;
  }
  return fallback;
}

export function makeStudioId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function CastRosterEditor({
  cast,
  onChange,
}: {
  cast: StoryCastMember[];
  onChange: (next: StoryCastMember[]) => void;
}) {
  if (cast.length === 0) {
    return (
      <p className="hint" style={{ margin: 0 }}>
        No cast members yet. Add a character to populate scenes.
      </p>
    );
  }

  const updateMember = (idx: number, patch: Partial<StoryCastMember>) => {
    onChange(cast.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
  };

  return (
    <div className="story-cast-editor-list">
      {cast.map((m, idx) => {
        const avatarSrc = safeStoryImgSrc(
          m.avatar,
          `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(m.name || `cast_${idx}`)}`
        );
        return (
          <div className="story-editor-item" key={m.id || idx}>
            <div className="story-editor-item-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="story-cast-avatar-preview"
                  src={avatarSrc}
                  alt={m.name || 'Cast'}
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/favicon.svg';
                  }}
                />
                <div>
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {m.name || `Character ${idx + 1}`}
                  </strong>
                  <div className="mono-tag">{m.roleTier}</div>
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => onChange(cast.filter((_, i) => i !== idx))}
              >
                Remove
              </button>
            </div>

            <div className="form-row-2col">
              <FormField label="Name" required variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    className="form-input"
                    value={m.name}
                    onChange={(e) => updateMember(idx, { name: e.target.value })}
                  />
                )}
              </FormField>
              <FormField label="Role Tier" variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <div className="select-wrap">
                    <select
                      id={id}
                      className="select-control"
                      value={m.roleTier}
                      onChange={(e) =>
                        updateMember(idx, {
                          roleTier: e.target.value as StoryCastMember['roleTier'],
                        })
                      }
                    >
                      <option value="lead">Lead</option>
                      <option value="supporting">Supporting</option>
                      <option value="antagonist">Antagonist</option>
                      <option value="minor">Minor</option>
                    </select>
                  </div>
                )}
              </FormField>
            </div>

            <div className="form-row-2col">
              <FormField label="Avatar URL" variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    className="form-input"
                    value={m.avatar}
                    onChange={(e) => updateMember(idx, { avatar: e.target.value })}
                  />
                )}
              </FormField>
              <FormField label="Speech Style / Voice" variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <input
                    id={id}
                    type="text"
                    className="form-input"
                    value={m.speechStyle}
                    onChange={(e) => updateMember(idx, { speechStyle: e.target.value })}
                  />
                )}
              </FormField>
            </div>

            <div className="form-row-2col">
              <FormField label="Personality & Motivation" variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <textarea
                    id={id}
                    className="form-textarea"
                    rows={2}
                    value={m.motivation || m.personality}
                    onChange={(e) =>
                      updateMember(idx, {
                        motivation: e.target.value,
                        personality: m.personality || e.target.value,
                      })
                    }
                  />
                )}
              </FormField>
              <FormField label="Friction Trigger & Canon Intro" variant="studio" style={{ margin: 0 }}>
                {({ id }) => (
                  <textarea
                    id={id}
                    className="form-textarea"
                    rows={2}
                    value={m.frictionTrigger || m.canonArcIntro}
                    onChange={(e) => updateMember(idx, { frictionTrigger: e.target.value })}
                  />
                )}
              </FormField>
            </div>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '.82rem',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={m.isPlayableCanon !== false}
                onChange={(e) => updateMember(idx, { isPlayableCanon: e.target.checked })}
              />
              <span>Playable Canon Character in Pre-Play Lobby</span>
            </label>
          </div>
        );
      })}
    </div>
  );
}

export function LorebookEditorList({
  lorebooks,
  onChange,
}: {
  lorebooks: StoryLorebookEntry[];
  onChange: (next: StoryLorebookEntry[]) => void;
}) {
  if (lorebooks.length === 0) {
    return (
      <p className="hint" style={{ margin: 0 }}>
        No lorebook entries yet. Add locations, factions, or rules that trigger dynamically when mentioned.
      </p>
    );
  }

  const updateEntry = (idx: number, patch: Partial<StoryLorebookEntry>) => {
    onChange(lorebooks.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  return (
    <div className="story-lore-editor-list">
      {lorebooks.map((l, idx) => (
        <div className="story-editor-item" key={l.id || idx}>
          <div className="story-editor-item-head">
            <strong style={{ color: 'var(--text-primary)' }}>
              {l.title || `Lore Entry ${idx + 1}`}
            </strong>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => onChange(lorebooks.filter((_, i) => i !== idx))}
            >
              Remove
            </button>
          </div>

          <div className="form-row-2col">
            <FormField label="Title" required variant="studio" style={{ margin: 0 }}>
              {({ id }) => (
                <input
                  id={id}
                  type="text"
                  className="form-input"
                  value={l.title}
                  onChange={(e) => updateEntry(idx, { title: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="Category" variant="studio" style={{ margin: 0 }}>
              {({ id }) => (
                <div className="select-wrap">
                  <select
                    id={id}
                    className="select-control"
                    value={l.category}
                    onChange={(e) =>
                      updateEntry(idx, {
                        category: e.target.value as StoryLorebookEntry['category'],
                      })
                    }
                  >
                    <option value="location">Location</option>
                    <option value="faction">Faction</option>
                    <option value="rule">Rule</option>
                    <option value="event">Event</option>
                    <option value="arc">Arc</option>
                    <option value="item">Item</option>
                  </select>
                </div>
              )}
            </FormField>
          </div>

          <div className="form-row-2col">
            <FormField label="Trigger Keywords (comma-separated)" variant="studio" style={{ margin: 0 }}>
              {({ id }) => (
                <input
                  id={id}
                  type="text"
                  className="form-input"
                  value={(l.keywords || []).join(', ')}
                  onChange={(e) =>
                    updateEntry(idx, {
                      keywords: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                />
              )}
            </FormField>
            <FormField label="Priority (1–10)" variant="studio" style={{ margin: 0 }}>
              {({ id }) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={10}
                  className="form-input"
                  value={Number(l.priority) || 5}
                  onChange={(e) =>
                    updateEntry(idx, {
                      priority: Math.min(10, Math.max(1, Number(e.target.value) || 5)),
                    })
                  }
                />
              )}
            </FormField>
          </div>

          <FormField label={`Lore Content (${l.content.length}/800 chars)`} variant="studio" style={{ margin: 0 }}>
            {({ id }) => (
              <textarea
                id={id}
                className="form-textarea"
                rows={2}
                maxLength={800}
                value={l.content}
                onChange={(e) => updateEntry(idx, { content: e.target.value.slice(0, 800) })}
              />
            )}
          </FormField>
        </div>
      ))}
    </div>
  );
}

export function ImportCharactersModal({
  open,
  existingCast,
  onClose,
  onConfirm,
}: {
  open: boolean;
  existingCast: StoryCastMember[];
  onClose: () => void;
  onConfirm: (members: StoryCastMember[]) => void;
}) {
  const { user } = useAuth();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<'all' | 'mine'>('all');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    api
      .getCharacters({ view: 'full' })
      .then((list) => {
        if (active) setCharacters(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (active) setCharacters([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const scopedList =
    scope === 'mine' && user
      ? characters.filter(
          (c) => (c.ownerUserId || c.owner_user_id) === user.id || c.creator === `@${user.username}`
        )
      : characters;
  const filtered = q
    ? scopedList.filter((c) => String(c.name || '').toLowerCase().includes(q))
    : scopedList;

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirm = () => {
    const existingLinks = new Set(existingCast.map((m) => m.sourceCharacterId).filter(Boolean));
    const imported: StoryCastMember[] = characters
      .filter((c) => selectedIds.has(c.id) && !existingLinks.has(c.id))
      .map((c, idx) => ({
        id: makeStudioId('cast'),
        storyId: '',
        sourceCharacterId: c.id,
        name: String(c.name || 'Imported Character'),
        roleTier: existingCast.length + idx === 0 ? 'lead' : 'supporting',
        avatar: String(c.avatar || ''),
        appearance: String(c.appearance || ''),
        personality: String(c.personality || ''),
        motivation: String(c.abilities || c.personality || ''),
        frictionTrigger: String(c.relationshipDynamic || c.relationship_dynamic || ''),
        speechStyle: String(c.speakingStyle || c.speaking_style || ''),
        canonArcIntro: String(c.greeting || ''),
        keywords: Array.isArray(c.categories) ? c.categories.map(String) : [],
        isPlayableCanon: false,
        wikiUrl: '',
        sortOrder: existingCast.length + idx,
      }));
    setSelectedIds(new Set());
    onConfirm(imported);
  };

  return (
    <div
      className="story-import-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Import Characters into Story Cast"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="story-import-modal">
        <div className="story-import-modal-head">
          <h3 className="card-heading" style={{ margin: 0 }}>
            Import from My Characters
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size="1em" strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <div className="story-import-modal-body">
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="search"
              aria-label="Search characters to import"
              className="form-input"
              style={{ flex: 1, minWidth: '180px' }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search characters..."
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => setScope((s) => (s === 'mine' ? 'all' : 'mine'))}
            >
              {scope === 'mine' ? 'Showing: My Characters' : 'Showing: All Characters'}
            </button>
          </div>

          {loading ? (
            <p className="hint">Loading characters...</p>
          ) : filtered.length === 0 ? (
            <p className="hint">No matching characters found.</p>
          ) : (
            <div className="story-import-grid">
              {filtered.map((c) => {
                const checked = selectedIds.has(c.id);
                const avatarSrc = safeStoryImgSrc(
                  c.avatar,
                  `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(c.name || 'char')}`
                );
                return (
                  <label
                    key={c.id}
                    className={`wiki-candidate-card ${checked ? 'is-selected' : ''}`}
                  >
                    <input
                      type="checkbox"
                      className="wiki-candidate-checkbox"
                      checked={checked}
                      onChange={() => toggleId(c.id)}
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      className="wiki-candidate-portrait"
                      src={avatarSrc}
                      alt={c.name}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/favicon.svg';
                      }}
                    />
                    <div className="wiki-candidate-meta">
                      <div className="wiki-candidate-title">{c.name}</div>
                      <div className="wiki-candidate-blurb">{c.tagline || c.personality || ''}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div className="story-import-modal-foot">
          <span className="mono-tag">{selectedIds.size} selected</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-island btn-sm" onClick={handleConfirm}>
              <span>Add Selected to Cast</span>
              <span className="btn-island-icon" aria-hidden="true">
                <Check size="1em" strokeWidth={1.6} />
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
