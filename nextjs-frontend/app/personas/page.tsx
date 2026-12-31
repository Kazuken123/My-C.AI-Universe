import React from 'react';
import type { Metadata } from 'next';
import PersonasClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Personas',
  description: 'Create and manage your roleplay personas for character and story scenes.',
};

export default function PersonasPage() {
  return <PersonasClientPage />;
}
