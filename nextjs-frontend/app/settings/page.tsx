'use client';

import React from 'react';
import { SettingsWorkspace } from '@/components/settings/settings-workspace';

export default function SettingsPage() {
  return (
    <div className="content-container atlas-workspace">
      <div className="settings-page-shell">
        <SettingsWorkspace mode="page" isOpen />
      </div>
    </div>
  );
}
