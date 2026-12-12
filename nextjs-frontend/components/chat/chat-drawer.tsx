'use client';

import React, { useEffect, useRef } from 'react';

interface ChatDrawerProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function ChatDrawer({ open, onClose, children, className = '', ...label }: ChatDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  function isBackdrop(event: React.MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const { top, right, bottom, left } = event.currentTarget.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  }

  return (
    <dialog
      {...label}
      ref={dialogRef}
      className={`atlas-chat-dialog ${className}`}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={event => { backdropPress.current = isBackdrop(event); }}
      onClick={event => {
        if (backdropPress.current && isBackdrop(event)) onClose();
        backdropPress.current = false;
      }}
    >
      {children}
    </dialog>
  );
}
