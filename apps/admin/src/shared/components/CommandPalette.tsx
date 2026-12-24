import { useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Input, Modal, Tag, Typography, type InputRef } from 'antd';
import { EnterOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { AdminModuleKey } from '@meiliclub/shared';
import { useAuth } from '../auth';
import { ADMIN_BRAND_COLORS } from '../theme/adminTheme';
import {
  buildCommandPaletteEntries,
  filterCommandPaletteEntries,
  type CommandPaletteEntry,
} from './commandPaletteUtils';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  enabledModules?: ReadonlySet<AdminModuleKey>;
}

/**
 * ⌘K / Ctrl+K 快速跳转命令面板：
 * 按中文菜单名、子 Tab 名、路径关键词模糊搜索当前用户可见的全部页面与子 Tab，回车直达。
 */
export function CommandPalette({ open, onClose, enabledModules }: CommandPaletteProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const inputRef = useRef<InputRef>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const allEntries = useMemo(
    () => buildCommandPaletteEntries(user, enabledModules),
    [user, enabledModules],
  );

  const filtered = useMemo(
    () => filterCommandPaletteEntries(allEntries, query),
    [allEntries, query],
  );

  const safeActiveIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleClose = () => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  };

  const handleSelect = (entry: CommandPaletteEntry) => {
    handleClose();
    navigate(entry.path);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[safeActiveIndex] ?? filtered[0];
      if (target) handleSelect(target);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={handleClose}
      footer={null}
      closable={false}
      width={560}
      styles={{ body: { padding: 0 } }}
      destroyOnHidden
    >
      <div onKeyDown={handleKeyDown}>
        <div
          style={{
            padding: '12px 16px',
            borderBottom: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
          }}
        >
          <Input
            ref={inputRef}
            size="large"
            variant="borderless"
            prefix={<SearchOutlined style={{ color: ADMIN_BRAND_COLORS.primary }} />}
            placeholder="搜索页面、子 Tab 或路径关键词（如：会员等级、分账、区域码）..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            allowClear
          />
        </div>

        <div style={{ maxHeight: 380, overflowY: 'auto', padding: '8px' }}>
          {filtered.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="未找到匹配的页面或子 Tab"
              style={{ margin: '32px 0' }}
            />
          ) : (
            <div role="listbox" aria-label="快速跳转结果">
              {filtered.map((item, idx) => {
                const isActive = idx === safeActiveIndex;
                return (
                  <div
                    key={item.id}
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(item)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      background: isActive ? ADMIN_BRAND_COLORS.primaryBg : 'transparent',
                      transition: 'background 0.12s',
                    }}
                  >
                    <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Tag
                        color={item.isTab ? 'default' : 'purple'}
                        style={{ marginInlineEnd: 0, flexShrink: 0 }}
                      >
                        {item.group}
                      </Tag>
                      <Typography.Text strong={!item.isTab} ellipsis>
                        {item.label}
                      </Typography.Text>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {item.path}
                      </Typography.Text>
                      {isActive && (
                        <EnterOutlined
                          style={{ color: ADMIN_BRAND_COLORS.primary, fontSize: 12 }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            padding: '8px 16px',
            borderTop: `1px solid ${ADMIN_BRAND_COLORS.borderSecondary}`,
            background: '#FAFAFC',
            borderRadius: '0 0 8px 8px',
            fontSize: 12,
            color: '#8C8A9A',
          }}
        >
          <span>↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
          <span>共 {filtered.length} 个入口</span>
        </div>
      </div>
    </Modal>
  );
}
