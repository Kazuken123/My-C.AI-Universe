import React from 'react';
import type { Metadata } from 'next';
import '@/app/admin.css';
import AdminClientPage from './client-entry';

export const metadata: Metadata = {
  title: 'Admin Console',
  description: 'Monitor system health, users, characters, and inference endpoints.',
};

export default function AdminPage() {
  return <AdminClientPage />;
}
