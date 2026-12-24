import {
  ADMIN_NAV,
  canSeeNavPage,
  canSeeNavTab,
  isNavGroup,
  type AdminModuleKey,
  type NavPermissionUser,
} from '@meiliclub/shared';

export interface CommandPaletteEntry {
  id: string;
  label: string;
  group: string;
  path: string;
  isTab: boolean;
  searchText: string;
}

/** 从 ADMIN_NAV 构建当前用户可见的页面与子 Tab 可搜索索引（纯函数，便于单测） */
export function buildCommandPaletteEntries(
  user?: NavPermissionUser | null,
  enabledModules?: ReadonlySet<AdminModuleKey>,
): CommandPaletteEntry[] {
  const entries: CommandPaletteEntry[] = [];

  for (const navEntry of ADMIN_NAV) {
    if (!isNavGroup(navEntry)) {
      if (canSeeNavPage(navEntry, user, enabledModules)) {
        entries.push({
          id: navEntry.key,
          label: navEntry.label,
          group: '工作台',
          path: navEntry.key,
          isTab: false,
          searchText: `${navEntry.label} ${navEntry.key}`.toLowerCase(),
        });
      }
      continue;
    }

    for (const page of navEntry.pages) {
      if (!canSeeNavPage(page, user, enabledModules)) continue;
      entries.push({
        id: page.key,
        label: page.label,
        group: navEntry.label,
        path: page.key,
        isTab: false,
        searchText: `${navEntry.label} ${page.label} ${page.key}`.toLowerCase(),
      });

      if (page.tabs?.length) {
        for (const tab of page.tabs) {
          if (!canSeeNavTab(tab, page, user)) continue;
          const tabPath = tab.path ?? `${page.key}?tab=${tab.key}`;
          const keywords = (tab.keywords ?? []).join(' ');
          entries.push({
            id: `${page.key}#${tab.key}`,
            label: `${page.label} · ${tab.label}`,
            group: navEntry.label,
            path: tabPath,
            isTab: true,
            searchText:
              `${navEntry.label} ${page.label} ${tab.label} ${tab.key} ${tabPath} ${keywords}`.toLowerCase(),
          });
        }
      }
    }
  }

  return entries;
}

/** 空格分词模糊匹配：每个词均需命中即可（支持中文菜单名 / 子 Tab 名 / 路径关键词） */
export function filterCommandPaletteEntries(
  entries: readonly CommandPaletteEntry[],
  query: string,
): CommandPaletteEntry[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...entries];
  return entries.filter((entry) => tokens.every((token) => entry.searchText.includes(token)));
}
