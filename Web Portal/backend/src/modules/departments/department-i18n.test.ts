import { describe, expect, it } from 'vitest';
import { translateText } from '../../lib/server-i18n';
import { words } from '../../lib/export-i18n';

describe('Department Management in Arabic', () => {
  it('translates the department refusals, fixed and with holes', () => {
    expect(translateText('That department is inactive.', 'ar')).toBe('هذا القسم غير نشط.');
    expect(translateText('No department named “Acme Works”.', 'ar')).toBe('لا يوجد قسم باسم «Acme Works».');
    expect(translateText('At most 20 Heads.', 'ar')).toBe('20 رؤساء على الأكثر.');
  });

  it('has the Departments report words for the exports', () => {
    expect(words('ar').t('Departments report')).toBe('تقرير الأقسام');
    expect(words('ar').t('{name} (inactive)', { name: 'Acme' })).toBe('Acme (غير نشط)');
  });
});
