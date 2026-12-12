import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResponseLabView } from '@/components/response-lab/response-lab-view';

export const metadata: Metadata = {
  title: 'Response Lab · My C.AI Universe',
  description:
    'Explore character responses, choose what feels right, and build your private preference collection.',
  alternates: {
    canonical: '/response-lab',
  },
};

export default function ResponseLabPage() {
  return (
    <Suspense fallback={<div className="lab-page" style={{ padding: '2rem', color: '#9494a0' }}>Loading Response Lab…</div>}>
      <ResponseLabView />
    </Suspense>
  );
}
