'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Clapperboard } from 'lucide-react';
import type { StoryWithLike } from '@/types/story';
import { getNextOptionIndex } from '@/lib/tabs-navigation';
import { useUserPreferences } from '@/context/user-preferences-context';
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
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { accountPreferences } = useUserPreferences();
  const enterToSend = accountPreferences.chat.enterToSend;

  const trimmedStart = value.trimStart();
  const isSlashTyping = (trimmedStart.startsWith('/') && !dismissed) || forceOpen;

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

  const options = [...cmdItems, ...castItems];
  const showPalette = !isStreaming && isSlashTyping && options.length > 0;
  const safeActiveIndex = options.length > 0 ? Math.min(activeIndex, options.length - 1) : 0;
  const activeOptionId = showPalette ? `story-slash-option-${safeActiveIndex}` : undefined;

  useEffect(() => {
    setActiveIndex(0);
  }, [trimmedStart, forceOpen]);

  useEffect(() => {
    const field = textareaRef.current;
    if (!field || CSS.supports('field-sizing', 'content')) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);

  const selectOption = (opt: (typeof options)[number]) => {
    if (opt.kind === 'command') {
      const nextVal = opt.cmd === '/recap' ? '/recap' : `${opt.cmd} `;
      onChange(nextVal);
      setDismissed(false);
      if (opt.cmd === '/recap') {
        setForceOpen(false);
        onSend('/recap');
      } else {
        textareaRef.current?.focus();
      }
      return;
    }

    onChange(`${opt.cmd} `);
    setForceOpen(false);
    setDismissed(true);
    textareaRef.current?.focus();
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming) return;
    setForceOpen(false);
    setDismissed(false);
    const clean = value.trim();
    if (!clean) {
      onContinue();
      return;
    }
    onSend(clean);
  };

  return (
    <div className="atlas-chat-composer shrink-0 px-4 pt-3 pb-4 md:px-5 md:pt-3.5 md:pb-5 border-t border-border-hairline bg-gradient-to-t from-canvas via-canvas/90 to-transparent backdrop-blur-md">
      <div className="chat-composer-inner" style={{ position: 'relative', maxWidth: 'var(--atlas-reading-width, 55rem)', margin: '0 auto' }}>
        {showPalette && (
          <div className="story-slash-palette">
            <div className="story-slash-palette-head" id="storySlashPaletteHead">
              {spaceMatch ? `Select Cast for ${spaceMatch[1]}` : 'Director Steering Commands'}
            </div>
            <div
              id="storySlashPalette"
              role="listbox"
              aria-label="Story Director Slash Commands"
            >
              {options.map((opt, idx) => {
                const optionId = `story-slash-option-${idx}`;
                const isSelected = idx === safeActiveIndex;
                if (opt.kind === 'command') {
                  return (
                    <div
                      key={opt.cmd}
                      id={optionId}
                      role="option"
                      aria-selected={isSelected}
                      className="story-slash-item"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectOption(opt)}
                    >
                      <span className="story-slash-item-left">
                        <span className="story-slash-cmd">{opt.usage}</span>
                        <span className="story-slash-desc">{opt.desc}</span>
                      </span>
                    </div>
                  );
                }
                return (
                  <div
                    key={opt.cmd}
                    id={optionId}
                    role="option"
                    aria-selected={isSelected}
                    className="story-slash-item"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectOption(opt)}
                  >
                    <span className="story-slash-item-left">
                      {opt.avatar && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img className="story-slash-item-avatar" src={safeStoryImgSrc(opt.avatar)} alt="" />
                      )}
                      <span className="story-slash-cmd">{opt.title}</span>
                    </span>
                    <span className={`story-slash-badge ${opt.present ? '' : 'is-dormant'}`}>
                      {opt.present ? 'In scene' : 'Dormant'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="atlas-composer-pill story-composer flex min-w-0 items-center gap-2 rounded-2xl border border-border-subtle px-2.5 py-2">
          <button
            type="button"
            className="btn-secondary btn-sm shrink-0"
            aria-label="Toggle slash commands"
            disabled={isStreaming}
            aria-expanded={showPalette}
            aria-controls={showPalette ? 'storySlashPalette' : undefined}
            title="Director Slash Commands (/event, /summon, /timeskip, /meanwhile, /recap)"
            onClick={() => {
              setDismissed(false);
              setForceOpen((o) => !o);
              textareaRef.current?.focus();
            }}
          >
            <span>/</span>
          </button>

          <button
            type="button"
            className="btn-secondary btn-sm story-autoplay-btn shrink-0"
            aria-label="Auto-Play"
            disabled={isStreaming}
            title="Let the Story Director advance the ensemble scene automatically"
            onClick={onAutoPlay}
          >
            <Clapperboard size="1em" strokeWidth={1.6} aria-hidden="true" />
            <span>Auto-Play</span>
          </button>

          <textarea
            ref={textareaRef}
            aria-label={`Compose action in ${story.title}`}
            className="min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-2 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:outline-none disabled:opacity-50"
            rows={1}
            value={value}
            disabled={isStreaming}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showPalette}
            aria-controls={showPalette ? 'storySlashPalette' : undefined}
            aria-activedescendant={activeOptionId}
            placeholder={
              enterToSend
                ? 'Act or type / for commands…'
                : 'Act or type / (Ctrl/Cmd + Enter to send)…'
            }
            onChange={(e) => {
              onChange(e.target.value);
              setDismissed(false);
              if (!e.target.value.startsWith('/')) setForceOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (showPalette) {
                const nextIdx = getNextOptionIndex(safeActiveIndex, options.length, e.key);
                if (nextIdx !== null) {
                  e.preventDefault();
                  setActiveIndex(nextIdx);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setForceOpen(false);
                  setDismissed(true);
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  selectOption(options[safeActiveIndex]);
                  return;
                }
              }
              if (enterToSend ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />

          <button
            type="submit"
            disabled={isStreaming}
            className="btn-island btn-sm atlas-composer-submit shrink-0"
            data-mode={value.trim() ? 'send' : 'continue'}
            title={value.trim() ? 'Send Action' : 'Continue Scene'}
          >
            <span>{isStreaming ? 'Streaming...' : value.trim() ? 'Send' : 'Continue'}</span>
          </button>
        </form>
      </div>
    </div>
  );
});
