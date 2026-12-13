import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResponseLabView } from '@/components/response-lab/response-lab-view';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  ...buildPageMetadata({
    title: 'Response Lab',
    description:
      'Compare AI character responses and save your private preference collection.',
    path: '/response-lab',
    noIndex: true,
  }),
  title: 'Response Lab',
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
