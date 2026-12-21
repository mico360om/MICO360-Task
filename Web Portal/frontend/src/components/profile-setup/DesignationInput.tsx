import { useId, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { profileSetupApi } from '../../api/profile-setup';
import { DESIGNATION_MAX } from '../../lib/designation';
import { fieldClass } from '../ui/Field';

/**
 * A designation (owner, 21 Dec 2026): free text, suggesting the ones already used in the person's companies
 * (`companyIds`: the companies an administrator chose for them).
 */
export function DesignationInput({
  id,
  value,
  onChange,
  invalid = false,
  required = false,
  describedBy,
  companyIds,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  required?: boolean;
  describedBy?: string;
  companyIds?: readonly string[];
  inputRef?: Ref<HTMLInputElement>;
}) {
  const listId = useId();
  const companies = [...(companyIds ?? [])].sort();
  const q = useQuery({ queryKey: ['designations', companies.join(',')], queryFn: () => profileSetupApi(apiClient).designations(companies), staleTime: 5 * 60_000 });
  const words = Array.isArray(q.data) ? q.data : [];
  return (
    <>
      <input
        ref={inputRef}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={DESIGNATION_MAX}
        list={words.length ? listId : undefined}
        autoComplete="organization-title"
        dir="auto"
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={fieldClass(invalid, 'w-full')}
      />
      {words.length ? (
        <datalist id={listId}>
          {words.map((w) => (
            <option key={w} value={w} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}
