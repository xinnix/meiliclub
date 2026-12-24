import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithAntd } from '../../test/render';
import { SourceOriginBadge } from './SourceOriginBadge';

describe('SourceOriginBadge（中台数据来源徽标）', () => {
  it('默认渲染「来源：一物一码中台」徽标', () => {
    renderWithAntd(<SourceOriginBadge source="itemcode" />);
    expect(screen.getByText('来源：一物一码中台')).toBeInTheDocument();
  });

  it('传入 syncedAt 时展示格式化同步时间', () => {
    renderWithAntd(<SourceOriginBadge source="itemcode" syncedAt="2026-12-20T08:30:00.000Z" />);
    expect(screen.getByText(/来源：一物一码中台/)).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
  });

  it('支持自定义 label 文案', () => {
    renderWithAntd(<SourceOriginBadge source="itemcode" label="中台同步只读" />);
    expect(screen.getByText('中台同步只读')).toBeInTheDocument();
  });
});
