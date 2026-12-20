'use client';

import React from 'react';
import { useUserPreferences } from '@/context/user-preferences-context';
import {
  CHAT_STYLE_OPTIONS,
  PROSE_FONT_OPTIONS,
  READING_WIDTH_OPTIONS,
  TEXT_SIZE_OPTIONS,
} from '../../../shared/domain/user-preferences.js';

export function SettingsChatPanel() {
  const {
    deviceProfile,
    accountPreferences,
    effectiveSettings,
    updateAccountPreferences,
  } = useUserPreferences();

  const { chat } = accountPreferences;

  return (
    <div className="settings-section">
      <div className="settings-section-head">
        <div>
          <h3>Chat &amp; Reading Experience</h3>
          <p>
            Customize how 1:1 conversations and interactive Story Mode prose render across screen sizes.
          </p>
        </div>
      </div>

      {/* Live Preview */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Live Reading Preview</span>
          <span className="mono-tag">
            {chat.style} · {effectiveSettings.chatFontSizeRem}rem · {chat.proseFont}
          </span>
        </div>
        <div
          className="settings-chat-preview"
          data-preview-style={chat.style}
          style={{
            fontFamily: effectiveSettings.chatProseFont,
            fontSize: `${effectiveSettings.chatFontSizeRem}rem`,
            lineHeight: effectiveSettings.chatLineHeight,
          }}
        >
          <div className="settings-preview-turn is-user">
            <div className="settings-preview-bubble">
              <em style={{ color: 'var(--text-secondary)' }}>
                I slide the rain-soaked envelope across the table without saying a word.
              </em>
            </div>
          </div>
          <div className="settings-preview-turn is-ai">
            <div className="settings-preview-bubble">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 4,
                  fontSize: '0.78em',
                  fontFamily: 'var(--font-sans)',
                }}
              >
                <strong style={{ color: '#79c9ef' }}>Soren</strong>
                {chat.showExpressionBadges && (
                  <span className="mono-tag" style={{ fontSize: '0.68em', padding: '1px 6px' }}>
                    GUARDED
                  </span>
                )}
              </div>
              <em style={{ color: 'var(--text-secondary)' }}>
                The overhead lamp hums as his thumb presses the broken wax seal.
              </em>{' '}
              &ldquo;You weren&apos;t supposed to open this before midnight.&rdquo;
            </div>
          </div>
          {chat.showSuggestedActions && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 4 }}>
              <span className="mono-tag" style={{ fontSize: '0.68rem' }}>Ask who sent it</span>
              <span className="mono-tag" style={{ fontSize: '0.68rem' }}>Reach for the envelope</span>
            </div>
          )}
        </div>
      </div>

      {/* Chat Layout Style */}
      <div className="settings-card">
        <span className="settings-card-title">Chat Layout Style</span>
        <div className="settings-option-grid settings-option-grid--3" role="group" aria-label="Chat layout style">
          {CHAT_STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={chat.style === opt.id}
              onClick={() => updateAccountPreferences({ chat: { style: opt.id } })}
            >
              <span>{opt.label}</span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Reading Width */}
      <div className="settings-card">
        <div className="settings-card-title-row">
          <span className="settings-card-title">Reading Column Width</span>
          <span className="mono-tag">Active: {effectiveSettings.readingWidthKey} ({effectiveSettings.readingWidthRem}rem)</span>
        </div>
        <div className="settings-option-grid" role="group" aria-label="Reading column width">
          {READING_WIDTH_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="settings-option-card"
              aria-pressed={chat.readingWidth === opt.id}
              onClick={() => updateAccountPreferences({ chat: { readingWidth: opt.id } })}
            >
              <span style={{ display: 'flex', alignItems: 'center', width: '100%', gap: 6 }}>
                <span>{opt.label}</span>
                {opt.id === 'auto' && (
                  <span className="settings-option-badge">{deviceProfile.recommended.readingWidth}</span>
                )}
              </span>
              <span className="settings-option-sub">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Message Text Size & Narration Font */}
      <div className="settings-modal-grid">
        <div className="settings-card">
          <span className="settings-card-title">Message Text Size</span>
          <div className="settings-option-grid" role="group" aria-label="Message text size">
            {TEXT_SIZE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="settings-option-card"
                aria-pressed={chat.textSize === opt.id}
                onClick={() => updateAccountPreferences({ chat: { textSize: opt.id } })}
              >
                <span>{opt.label}</span>
                <span className="settings-option-sub">{Math.round(opt.rem * 16)}px base</span>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-card">
          <span className="settings-card-title">Narration Font</span>
          <div className="settings-option-grid" role="group" aria-label="Narration font">
            {PROSE_FONT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="settings-option-card"
                aria-pressed={chat.proseFont === opt.id}
                onClick={() => updateAccountPreferences({ chat: { proseFont: opt.id } })}
              >
                <span>{opt.label}</span>
                <span className="settings-option-sub">{opt.description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Behavior Toggles */}
      <div className="settings-card">
        <span className="settings-card-title">Composer &amp; Display Behavior</span>

        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <strong>Press Enter to Send</strong>
            <span>When off, use Ctrl/Cmd + Enter to send and Enter for new lines.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Press Enter to send"
            aria-checked={chat.enterToSend}
            className="settings-switch"
            onClick={() => updateAccountPreferences({ chat: { enterToSend: !chat.enterToSend } })}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>

        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <strong>Auto-Scroll During Streaming</strong>
            <span>Keep the transcript pinned to the bottom as new dialogue streams in.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Auto-scroll during streaming"
            aria-checked={chat.autoScroll}
            className="settings-switch"
            onClick={() => updateAccountPreferences({ chat: { autoScroll: !chat.autoScroll } })}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>

        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <strong>Suggested Action Chips</strong>
            <span>Show contextual next-move chips below Story Mode replies.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Show suggested action chips"
            aria-checked={chat.showSuggestedActions}
            className="settings-switch"
            onClick={() => updateAccountPreferences({ chat: { showSuggestedActions: !chat.showSuggestedActions } })}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>

        <div className="settings-toggle-row">
          <div className="settings-toggle-copy">
            <strong>Expression &amp; Mood Badges</strong>
            <span>Display emotion tags beside speaker headers in multi-character stories.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Show expression and mood badges"
            aria-checked={chat.showExpressionBadges}
            className="settings-switch"
            onClick={() => updateAccountPreferences({ chat: { showExpressionBadges: !chat.showExpressionBadges } })}
          >
            <span className="settings-switch-thumb" />
          </button>
        </div>
      </div>
    </div>
  );
}
