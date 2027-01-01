import { describe, expect, it } from 'vitest';
import { ADMIN_SECTIONS } from '@/lib/admin-sections';
import { providerPropsFor } from '@/lib/i18n/catalogue';
import { createTranslator } from '@/lib/i18n/core';
import { COMMUNITY_NAV_GROUPS, USER_NAV_GROUPS, communityNavGroups, filterNavGroups, isNavItemActive } from '../settings-nav';

function translator(locale: string) {
  const props = providerPropsFor(locale);
  return createTranslator(props.locale, props.messages);
}
const labels = (locale: string, query: string) => {
  const t = translator(locale);
  return filterNavGroups(communityNavGroups(ADMIN_SECTIONS), query, t, locale).flatMap((g) => g.items.map((i) => t(i.labelKey)));
};

describe('community settings navigation', () => {
  it('lists every admin section exactly once', () => {
    const listed = COMMUNITY_NAV_GROUPS.flatMap((group) => group.sections);
    expect([...listed].sort()).toEqual([...ADMIN_SECTIONS].sort());
  });

  it('shows a viewer only the sections they may open, without empty groups', () => {
    const groups = communityNavGroups(['members', 'audit']);
    expect(groups.map((g) => g.id)).toEqual(['community', 'safety']);
    expect(groups.flatMap((g) => g.items)).toHaveLength(2);
  });

  it('finds a page by its name or by what is on it', () => {
    expect(labels('en', 'rol')).toContain('Roles & Permissions');
    expect(labels('en', 'captcha')).toEqual(['Authentication']);
    expect(labels('en', 'no such page')).toEqual([]);
    expect(labels('en', '  ')).toHaveLength(ADMIN_SECTIONS.length);
  });

  it('ignores Turkish dots and accents in the search', () => {
    const exact = labels('tr', 'üyeler');
    expect(exact).toHaveLength(1);
    expect(labels('tr', 'uyeler')).toEqual(exact);
    expect(labels('tr', 'ÜYELER')).toEqual(exact);
  });

  it('marks the page at the path, and an index page only on itself', () => {
    const items = USER_NAV_GROUPS.flatMap((g) => g.items);
    const active = (path: string) => items.filter((item) => isNavItemActive(item, path)).map((item) => item.href);
    expect(active('/settings')).toEqual(['/settings']);
    expect(active('/settings/profile')).toEqual(['/settings/profile']);
  });
});
