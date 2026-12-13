'use client';

import React from 'react';
import { Clapperboard } from 'lucide-react';
import type { StoryNarrativeState, StoryTurnDirectorEvent, StoryWithLike } from '@/types/story';
import { stripStreamingStateTags } from '@/lib/chat-utils';
import { resolveStorySpeakerAvatar } from '../../../shared/domain/character-expressions.js';
import { safeStoryImgSrc } from './story-studio-editors';

const STORY_SPEAKER_PALETTE = ['#c4b5fd', '#79c9ef', '#34d399', '#fbbf24', '#f472b6', '#a5b4fc'];

function getNpcMoodFromState(matched: { id?: string; name?: string } | undefined, speakerName: string, storyState?: StoryNarrativeState | null) {
  const npcRelations = storyState?.npcRelations && typeof storyState.npcRelations === 'object' ? storyState.npcRelations : null;
  if (!npcRelations) return 'Calm';
  const cname = String(matched?.name || speakerName || '').trim().toLowerCase();
  const rel =
    (matched?.id && npcRelations[matched.id]) ||
    (matched?.name && npcRelations[matched.name]) ||
    npcRelations[speakerName] ||
    Object.values(npcRelations).find((r) => String(r?.name || '').trim().toLowerCase() === cname) ||
    null;
  return rel?.disposition || 'Calm';
}

function getSpeakerVisual(
  speakerName: string,
  story: StoryWithLike | null,
  dialogueText = '',
  storyState?: StoryNarrativeState | null
) {
  const cleanName = String(speakerName || '').trim();
  const lower = cleanName.toLowerCase();
  const cast = Array.isArray(story?.cast) ? story.cast : [];
  let matched = cast.find((c) => String(c?.name || '').trim().toLowerCase() === lower);
  if (!matched && lower.length >= 2) {
    const partial = cast.filter((c) => {
      const cname = String(c?.name || '').trim().toLowerCase();
      return cname && (cname.startsWith(lower) || cname.split(/\s+/)[0] === lower);
    });
    if (partial.length === 1) matched = partial[0];
  }
  let hash = 0;
  for (let i = 0; i < lower.length; i += 1) {
    hash = ((hash << 5) - hash + lower.charCodeAt(i)) | 0;
  }
  const color = STORY_SPEAKER_PALETTE[Math.abs(hash) % STORY_SPEAKER_PALETTE.length];
  const npcMood = getNpcMoodFromState(matched, cleanName, storyState);
  const { avatar: resolvedAvatar, expression } = resolveStorySpeakerAvatar(matched, dialogueText, npcMood);
  return {
    name: matched?.name || cleanName,
    avatar: resolvedAvatar ? safeStoryImgSrc(resolvedAvatar, '') : '',
    color,
    expression,
  };
}

const InlineFormattedParagraph = React.memo(function InlineFormattedParagraph({ text }: { text: string }) {
  const formatted = text
    .replace(/\*\*([^*]+)\*\*/g, '___BOLD_START___$1___BOLD_END___')
    .replace(/\*([^*]+)\*/g, '___ITALIC_START___$1___ITALIC_END___');

  const parts = formatted.split(/(___(?:BOLD|ITALIC)_(?:START|END)___)/);
  let inBold = false;
  let inItalic = false;

  return (
    <p className="break-words" style={{ margin: 0 }}>
      {parts.map((part, pIdx) => {
        if (part === '___BOLD_START___') {
          inBold = true;
          return null;
        }
        if (part === '___BOLD_END___') {
          inBold = false;
          return null;
        }
        if (part === '___ITALIC_START___') {
          inItalic = true;
          return null;
        }
        if (part === '___ITALIC_END___') {
          inItalic = false;
          return null;
        }
        if (inBold) {
          return (
            <strong key={pIdx} className="font-semibold text-text-primary">
              {part}
            </strong>
          );
        }
        if (inItalic) {
          return (
            <em key={pIdx} className="italic text-text-secondary">
              {part}
            </em>
          );
        }
        return <span key={pIdx}>{part}</span>;
      })}
    </p>
  );
});

type ParsedBlock =
  | { type: 'narration'; text: string }
  | { type: 'speaker'; name: string; text: string };

function parseEnsembleBlocks(rawText: string): ParsedBlock[] {
  const sanitized = stripStreamingStateTags(rawText);
  if (!sanitized) return [];

  const lines = String(sanitized).split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  let currentSpeaker: { name: string; lines: string[] } | null = null;
  let narrationBuf: string[] = [];

  const flushNarration = () => {
    if (narrationBuf.length > 0) {
      blocks.push({ type: 'narration', text: narrationBuf.join('\n') });
      narrationBuf = [];
    }
  };

  const flushSpeaker = () => {
    if (currentSpeaker) {
      blocks.push({ type: 'speaker', name: currentSpeaker.name, text: currentSpeaker.lines.join('\n') });
      currentSpeaker = null;
    }
  };

  for (const line of lines) {
    if (!line.trim()) {
      flushSpeaker();
      flushNarration();
      continue;
    }
    const boldMatch = line.match(/^\s*\*\*([^*\n]{1,60})\*\*\s*:\s*(.*)$/);
    const plainMatch = !boldMatch ? line.match(/^\s*([A-Z\u00C0-\u024F][\w\s'.-]{0,38})\s*:\s+(.+)$/) : null;
    const matchedName =
      boldMatch?.[1]?.trim() || (plainMatch && !/^https?$/i.test(plainMatch[1].trim()) ? plainMatch[1].trim() : '');
    const matchedBody = boldMatch ? boldMatch[2] : matchedName ? plainMatch?.[2] || '' : '';

    if (matchedName) {
      flushNarration();
      flushSpeaker();
      currentSpeaker = { name: matchedName, lines: matchedBody ? [matchedBody] : [] };
    } else if (currentSpeaker) {
      currentSpeaker.lines.push(line);
    } else {
      narrationBuf.push(line);
    }
  }
  flushSpeaker();
  flushNarration();
  return blocks;
}

export const MultiSpeakerContent = React.memo(function MultiSpeakerContent({
  text,
  story,
  directorBeat,
  storyState,
}: {
  text: string;
  story: StoryWithLike | null;
  directorBeat?: StoryTurnDirectorEvent | null;
  storyState?: StoryNarrativeState | null;
}) {
  const blocks = parseEnsembleBlocks(text);
  const showBanner = Boolean(directorBeat && directorBeat.beatType && directorBeat.beatType !== 'none');

  return (
    <div>
      {showBanner && directorBeat && (
        <div className="story-director-banner" data-beat-type={directorBeat.beatType}>
          <Clapperboard size="1em" strokeWidth={1.6} aria-hidden="true" />
          <span>{directorBeat.label || directorBeat.beatType}</span>
        </div>
      )}

      <div className="story-speaker-list">
        {blocks.map((block, idx) => {
          if (block.type === 'narration') {
            return (
              <div className="story-narration-block" key={idx}>
                {block.text.split('\n').map((l, li) => (
                  <InlineFormattedParagraph key={li} text={l} />
                ))}
              </div>
            );
          }

          const visual = getSpeakerVisual(block.name, story, block.text, storyState);
          return (
            <div
              className="story-speaker-block"
              key={idx}
              data-expression={visual.expression}
              style={{ '--speaker-color': visual.color } as React.CSSProperties}
            >
              <div className="story-speaker-head">
                {visual.avatar ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img className="story-speaker-avatar" src={visual.avatar} alt={visual.name} />
                ) : (
                  <span className="story-speaker-dot" aria-hidden="true" />
                )}
                <span>{visual.name}</span>
                {visual.expression && visual.expression !== 'neutral' && (
                  <span className="story-speaker-expr-pill">{visual.expression}</span>
                )}
              </div>
              <div className="story-speaker-body">
                {block.text.split('\n').map((l, li) => (
                  <InlineFormattedParagraph key={li} text={l} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
