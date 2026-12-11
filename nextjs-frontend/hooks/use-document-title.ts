'use client';

import { useEffect } from 'react';
import { formatPageTitle } from '@/lib/page-title';

export function useDocumentTitle(
  pageTitle?: string | null,
  fallbackTitle?: string,
): void {
  const formattedTitle = formatPageTitle(pageTitle, fallbackTitle);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = formattedTitle;
    }
  }, [formattedTitle]);
}
