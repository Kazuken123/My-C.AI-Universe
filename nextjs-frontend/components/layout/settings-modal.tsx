'use client';

import React from 'react';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { SettingsWorkspace } from '@/components/settings/settings-workspace';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export function SettingsModal({ isOpen, onClose, onSaved }: SettingsModalProps) {
  return (
    <ModalDialog
      id="globalSettingsModal"
      isOpen={isOpen}
      onClose={onClose}
      variant="modal"
      labelledBy="settingsModalTitle"
      className="settings-modal-dialog"
    >
      <SettingsWorkspace
        mode="modal"
        isOpen={isOpen}
        onClose={onClose}
        onSaved={onSaved}
      />
    </ModalDialog>
  );
}
