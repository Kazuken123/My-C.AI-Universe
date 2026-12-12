'use client';

import React, { useState, useRef } from 'react';
import type { StoryWithLike } from '@/types/story';
import { safeStoryImgSrc } from './story-studio-editors';

const STORY_SLASH_COMMANDS = [
  { cmd: '/event', usage: '/event [description]', desc: 'Trigger a world or plot event', hasCastAutocomplete: false },
  { cmd: '/summon', usage: '/summon <Name>', desc: 'Bring a cast member into the scene', hasCastAutocomplete: true },
  { cmd: '/timeskip', usage: '/timeskip [duration]', desc: 'Advance scene time or skip ahead', hasCastAutocomplete: false },
  { cmd: '/meanwhile', usage: '/meanwhile [Name]', desc: 'Cutaway to an off-screen character', hasCastAutocomplete: true },
  { cmd: '/recap', usage: '/recap', desc: 'Summarize current canon & story state', hasCastAutocomplete: false },
];

export interface StorySlashBarProps {
  story: StoryWithLike;
  presentCastNames: string[];
  value: string;
  onChange: (next: string) => void;
  onSend: (text: string) => void;
  onAutoPlay: () => void;
  onContinue: () => void;
  isStreaming: boolean;
}

export const StorySlashBar = React.memo(function StorySlashBar({
  story,
  presentCastNames,
  value,
  onChange,
  onSend,
  onAutoPlay,
  onContinue,
  isStreaming,
}: StorySlashBarProps) {
  const [forceOpen, setForceOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const trimmedStart = value.trimStart();
  const isSlashTyping = trimmedStart.startsWith('/') || forceOpen;

  const cast = Array.isArray(story.cast) ? story.cast : [];
  const presentLower = new Set(presentCastNames.map((n) => String(n || '').toLowerCase()));

  const spaceMatch = trimmedStart.match(/^(\/(?:summon|meanwhile))\s+(.*)$/i);
  const castItems = spaceMatch
    ? cast
        .filter((c) => c.name.toLowerCase().includes((spaceMatch[2] || '').toLowerCase()))
        .map((c) => ({
          kind: 'cast' as const,
          cmd: `${spaceMatch[1].toLowerCase()} ${c.name}`,
          title: c.name,
          avatar: c.avatar,
          present: presentLower.has(c.name.toLowerCase()),
        }))
    : [];

  const cmdItems = !spaceMatch
    ? STORY_SLASH_COMMANDS.filter((c) =>
        !trimmedStart || c.cmd.startsWith(trimmedStart.toLowerCase())
      ).map((c) => ({ kind: 'command' as const, ...c }))
    : [];

  const showPalette = isSlashTyping && (castItems.length > 0 || cmdItems.length > 0);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming) return;
    setForceOpen(false);
    const clean = value.trim();
    if (!clean) {
      onContinue();
      return;
    }
    onSend(clean);
  };

  return (
    <div className="atlas-chat-composer p-4 md:p-5 border-t border-border-hairline bg-canvas/85 backdrop-blur-md">
      <div className="chat-composer-inner" style={{ position: 'relative', maxWidth: '880px', margin: '0 auto' }}>
        {showPalette && (
          <div className="story-slash-palette" id="storySlashPalette" role="listbox" aria-label="Story Director Slash Commands">
            <div className="story-slash-palette-head">
              {spaceMatch ? `Select Cast for ${spaceMatch[1]}` : 'Director Steering Commands'}
            </div>
            {cmdItems.map((c) => (
              <button
                key={c.cmd}
                type="button"
                className="story-slash-item"
                onClick={() => {
                  const nextVal = c.cmd === '/recap' ? '/recap' : `${c.cmd} `;
                  onChange(nextVal);
                  if (c.cmd === '/recap') {
                    setForceOpen(false);
                    onSend('/recap');
                  } else {
                    textareaRef.current?.focus();
                  }
                }}
              >
                <span className="story-slash-item-left">
                  <span className="story-slash-cmd">{c.usage}</span>
                  <span className="story-slash-desc">{c.desc}</span>
                </span>
              </button>
            ))}
            {castItems.map((m) => (
              <button
                key={m.cmd}
                type="button"
                className="story-slash-item"
                onClick={() => {
                  onChange(`${m.cmd} `);
                  setForceOpen(false);
                  textareaRef.current?.focus();
                }}
              >
                <span className="story-slash-item-left">
                  {m.avatar && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img className="story-slash-item-avatar" src={safeStoryImgSrc(m.avatar)} alt="" />
                  )}
                  <span className="story-slash-cmd">{m.title}</span>
                </span>
                <span className={`story-slash-badge ${m.present ? '' : 'is-dormant'}`}>
                  {m.present ? 'In scene' : 'Dormant'}
                </span>
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            className="btn-secondary btn-sm"
            title="Director Slash Commands (/event, /summon, /timeskip, /meanwhile, /recap)"
            onClick={() => setForceOpen((o) => !o)}
          >
            <span>/</span>
          </button>

          <button
            type="button"
            className="btn-secondary btn-sm story-autoplay-btn"
            disabled={isStreaming}
            title="Let the Story Director advance the ensemble scene automatically"
            onClick={onAutoPlay}
          >
            <i className="ph-light ph-film-slate" aria-hidden="true" />
            <span>Auto-Play</span>
          </button>

          <textarea
            ref={textareaRef}
            className="form-textarea"
            rows={2}
            value={value}
            disabled={isStreaming}
            placeholder={`Act in ${story.title} or type / for /event, /summon, /timeskip, /meanwhile, /recap...`}
            onChange={(e) => {
              onChange(e.target.value);
              if (!e.target.value.startsWith('/')) setForceOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && showPalette) {
                setForceOpen(false);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            style={{ flex: 1, minHeight: '44px', maxHeight: '140px', resize: 'none' }}
          />

          <button
            type="submit"
            disabled={isStreaming}
            className="btn-island btn-sm atlas-composer-submit"
            data-mode={value.trim() ? 'send' : 'continue'}
            title={value.trim() ? 'Send Action' : 'Continue Scene'}
          >
            <span key={value.trim() ? 'send' : 'continue'}>{isStreaming ? 'Streaming...' : value.trim() ? 'Send' : 'Continue'}</span>
          </button>
        </form>
      </div>
    </div>
  );
});
