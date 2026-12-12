'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';

interface ReplyTakeProps {
  index: number;
  children: React.ReactNode;
}

// Keep only the outgoing copy during a switch. The live take owns the row height.
export function ReplyTake({ index, children }: ReplyTakeProps) {
  const current = useRef({ index, children });
  const [outgoing, setOutgoing] = useState<ReplyTakeProps | null>(null);

  useLayoutEffect(() => {
    const previous = current.current;
    current.current = { index, children };
    if (previous.index === index) return;
    const animate = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches;
    setOutgoing(animate ? previous : null);
  }, [index, children]);

  return (
    <div className="atlas-take" data-direction={outgoing && (outgoing.index < index ? 'next' : 'previous')}>
      {outgoing && (
        <div
          key={`outgoing-${outgoing.index}`}
          className="atlas-take-outgoing"
          aria-hidden="true"
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setOutgoing(null);
          }}
        >
          {outgoing.children}
        </div>
      )}
      <div className="atlas-take-current" key={index}>{children}</div>
    </div>
  );
}
