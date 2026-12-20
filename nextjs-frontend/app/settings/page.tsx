import React from 'react';
import type { Metadata } from 'next';
import { SettingsWorkspace } from '@/components/settings/settings-workspace';

export const metadata: Metadata = {
  title: 'Settings',
  description: 'Configure display resolution scaling, chat reading styles, Story & AI defaults, audio playback, and account identity.',
};

export default function SettingsPage() {
  return (
    <div className="content-container atlas-workspace">
      <div className="settings-page-shell">
        <SettingsWorkspace mode="page" isOpen />
      </div>
    </div>
  );
}
