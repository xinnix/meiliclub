import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithAntd } from '../../test/render';
import { SourceTag } from './SourceTag';

describe('SourceTag（数据来源标签）', () => {
  it('渲染 Mono 同步 / 本地手工 / 一物一码同步', () => {
    renderWithAntd(
      <>
        <SourceTag source="mono" />
        <SourceTag source="local" />
        <SourceTag source="itemcode" />
      </>,
    );
    expect(screen.getByText('Mono 同步')).toBeInTheDocument();
    expect(screen.getByText('本地手工')).toBeInTheDocument();
    expect(screen.getByText('一物一码同步')).toBeInTheDocument();
  });

  it('带 externalId 时展示源端主键后缀', () => {
    renderWithAntd(<SourceTag source="mono" externalId={9001} />);
    expect(screen.getByText('Mono 同步 #9001')).toBeInTheDocument();
  });
});
