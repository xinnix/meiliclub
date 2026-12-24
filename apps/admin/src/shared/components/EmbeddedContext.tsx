import { createContext, useContext } from 'react';

/**
 * 嵌入上下文：由 StandardTabbedPage 或嵌套容器自动提供 `true`，
 * 让内嵌的 StandardListPage 与自定义列表页自动去掉外层白底 Card / 24px 留白与重复大标题，
 * 避免 Tab 内出现双层卡片与双层标题嵌套。
 */
export const EmbeddedContext = createContext<boolean>(false);

export const useIsEmbedded = (): boolean => useContext(EmbeddedContext);
