import React, { Suspense } from 'react';
import '@/app/response-lab.css';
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
  alternates: {
    canonical: '/response-lab',
  },
};

export default function ResponseLabPage() {
  return (
    <Suspense fallback={<div className="lab-page lab-loading">Loading Response Lab…</div>}>
      <ResponseLabView />
    </Suspense>
  );
}
