import React from 'react';

export function ChatSkeleton({ story = false }: { story?: boolean } = {}) {
  return (
    <div className="atlas-chat-reader atlas-chat-loading" aria-busy="true">
      <h1 className="atlas-sr-only">{story ? 'Story' : 'Chat'}</h1>
      <span className="atlas-sr-only" role="status">{story ? 'Entering ensemble Story World...' : 'Opening chat'}</span>
      <div className="atlas-chat-load-header" aria-hidden="true">
        <span className="atlas-chat-load-avatar atlas-skeleton" />
        <div className="atlas-chat-load-label">
          <span className="atlas-skeleton" />
          <span className="atlas-skeleton" />
        </div>
      </div>
      {story && (
        <div className="atlas-chat-load-header atlas-chat-load-story-hud" aria-hidden="true">
          <span className="atlas-skeleton" />
          <span className="atlas-skeleton" />
        </div>
      )}
      {[false, true, false].map((fromUser, index) => (
        <div key={index} className={`atlas-chat-load-turn${fromUser ? ' atlas-chat-load-user' : ''}`} aria-hidden="true">
          <span className="atlas-chat-load-avatar atlas-skeleton" />
          <div className="atlas-chat-load-bubble">
            <span className="atlas-skeleton" />
            {!fromUser && <span className="atlas-skeleton" />}
          </div>
        </div>
      ))}
      <div className="atlas-chat-load-composer" aria-hidden="true">
        <span className="atlas-skeleton" />
        <span className="atlas-skeleton" />
      </div>
    </div>
  );
}
