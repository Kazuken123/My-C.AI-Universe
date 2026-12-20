'use client';

import React, { createContext, useContext, useId, useRef } from 'react';
import { getNextTabIndex } from '@/lib/tabs-navigation';

export { getNextTabIndex };

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
  getTabId: (value: string) => string;
  getPanelId: (value: string) => string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(componentName: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error(`<${componentName}> must be rendered inside <Tabs>.`);
  }
  return ctx;
}

export interface TabsProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  idPrefix?: string;
  children: React.ReactNode;
}

export function Tabs<T extends string = string>({
  value,
  onValueChange,
  idPrefix,
  children,
}: TabsProps<T>) {
  const reactId = useId();
  const baseId = idPrefix ? `${idPrefix}-${reactId}` : reactId;

  const ctx: TabsContextValue = {
    value,
    onValueChange: (next) => onValueChange(next as T),
    getTabId: (tabVal) => `${baseId}-tab-${tabVal}`,
    getPanelId: (tabVal) => `${baseId}-panel-${tabVal}`,
  };

  return <TabsContext.Provider value={ctx}>{children}</TabsContext.Provider>;
}

export interface TabListProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: 'horizontal' | 'vertical';
}

export function TabList({ onKeyDown, orientation = 'horizontal', children, ...rest }: TabListProps) {
  const ctx = useTabsContext('TabList');
  const listRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    const listEl = listRef.current;
    if (!listEl) return;

    const enabledTabs = Array.from(
      listEl.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled]):not([aria-disabled="true"])')
    );
    if (enabledTabs.length === 0) return;

    const activeEl = document.activeElement as HTMLElement | null;
    const targetTab = (event.target as HTMLElement | null)?.closest?.('[role="tab"]') as HTMLElement | null;
    const currentIndex = enabledTabs.indexOf(activeEl ?? targetTab ?? enabledTabs[0]);
    const nextIndex = getNextTabIndex(currentIndex, enabledTabs.length, event.key, orientation);

    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = enabledTabs[nextIndex];
    nextTab.focus();
    const nextValue = nextTab.dataset.tabValue;
    if (nextValue !== undefined && nextValue !== ctx.value) {
      ctx.onValueChange(nextValue);
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation={orientation}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface TabProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  value: string;
}

export const Tab = React.forwardRef<HTMLButtonElement, TabProps>(function Tab(
  { value, disabled, onClick, children, ...rest },
  ref
) {
  const ctx = useTabsContext('Tab');
  const isSelected = ctx.value === value;

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      id={ctx.getTabId(value)}
      aria-selected={isSelected}
      aria-controls={ctx.getPanelId(value)}
      tabIndex={isSelected ? 0 : -1}
      data-tab-value={value}
      disabled={disabled}
      onClick={(event) => {
        if (!disabled) {
          ctx.onValueChange(value);
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </button>
  );
});

export interface TabPanelProps extends React.HTMLAttributes<HTMLElement> {
  value: string;
  as?: 'div' | 'section';
  forceMount?: boolean;
}

export function TabPanel({
  value,
  as = 'div',
  forceMount = false,
  children,
  ...rest
}: TabPanelProps) {
  const ctx = useTabsContext('TabPanel');
  const isSelected = ctx.value === value;

  if (!isSelected && !forceMount) {
    return null;
  }

  const Component = as;
  return (
    <Component
      role="tabpanel"
      id={ctx.getPanelId(value)}
      aria-labelledby={ctx.getTabId(value)}
      hidden={!isSelected || undefined}
      {...rest}
    >
      {children}
    </Component>
  );
}
