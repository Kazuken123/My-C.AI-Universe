import React, { type ReactNode } from 'react';
import styles from './workspace-header.module.css';

export interface WorkspaceHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  back?: ReactNode;
  actions?: ReactNode;
  /** Inset is the page header inside the existing Settings workspace shell. */
  variant?: 'page' | 'inset';
  titleId?: string;
}

/** Shared editorial masthead for non-immersive authoring and account routes.
 * Route owners retain their own task actions, navigation and content.
 */
export function WorkspaceHeader({
  title, description, eyebrow, back, actions, variant = 'page', titleId,
}: WorkspaceHeaderProps) {
  return (
    <header className={`${styles.header} ${variant === 'inset' ? styles.inset : ''}`} data-workspace-header={variant}>
      <div className={styles.copy}>
        {(back || eyebrow) && (
          <div className={styles.context}>
            {back && <div className={styles.back}>{back}</div>}
            {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
          </div>
        )}
        <h1 id={titleId} className={`view-title ${styles.title}`}>{title}</h1>
        {description && <p className={`view-subtitle ${styles.description}`}>{description}</p>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}
