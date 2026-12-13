export interface FieldA11yOptions {
  invalid?: boolean;
  errorId?: string | null;
  describedBy?: string | Array<string | null | undefined | false>;
}

export interface FieldA11yProps {
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

/**
 * Returns a stable error element ID for a given form field ID (WCAG Technique G83).
 */
export function getFieldErrorId(fieldId: string): string {
  return `${fieldId}-error`;
}

/**
 * Returns a stable form-level error banner ID for linking invalid controls via aria-describedby.
 */
export function getFormErrorId(formId: string): string {
  return `${formId}-error`;
}

/**
 * Builds WCAG 2.2 SC 3.3.1 compliant `aria-invalid` (ARIA21) and `aria-describedby` (ARIA1)
 * attributes for form controls.
 */
export function getFieldA11yProps({
  invalid = false,
  errorId,
  describedBy,
}: FieldA11yOptions): FieldA11yProps {
  const ids: string[] = [];

  if (Array.isArray(describedBy)) {
    for (const entry of describedBy) {
      if (typeof entry === 'string' && entry.trim()) {
        ids.push(entry.trim());
      }
    }
  } else if (typeof describedBy === 'string' && describedBy.trim()) {
    ids.push(describedBy.trim());
  }

  if (invalid && typeof errorId === 'string' && errorId.trim()) {
    ids.push(errorId.trim());
  }

  const uniqueIds = Array.from(new Set(ids));
  const props: FieldA11yProps = {};

  if (invalid) {
    props['aria-invalid'] = true;
  }

  if (uniqueIds.length > 0) {
    props['aria-describedby'] = uniqueIds.join(' ');
  }

  return props;
}
