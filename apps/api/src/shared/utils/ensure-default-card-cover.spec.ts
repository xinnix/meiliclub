import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CARD_COVER_REL_PATH, ensureDefaultCardCover } from './ensure-default-card-cover';

const tmpDirs: string[] = [];
function makeTmp(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'meiliclub-cover-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('ensureDefaultCardCover', () => {
  it('目标不存在且源图存在 → 复制到 uploads/images/ 并返回 copied', () => {
    const root = makeTmp();
    const assetsDir = path.join(root, 'assets');
    const uploadPath = path.join(root, 'uploads');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(path.join(assetsDir, 'default-card-cover.png'), 'png-bytes');

    expect(ensureDefaultCardCover(uploadPath, assetsDir)).toBe('copied');
    const target = path.join(uploadPath, DEFAULT_CARD_COVER_REL_PATH);
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('png-bytes');
  });

  it('目标已存在 → 不覆盖（幂等返回 exists）', () => {
    const root = makeTmp();
    const assetsDir = path.join(root, 'assets');
    const uploadPath = path.join(root, 'uploads');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(path.join(assetsDir, 'default-card-cover.png'), 'new');
    const target = path.join(uploadPath, DEFAULT_CARD_COVER_REL_PATH);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, 'existing');

    expect(ensureDefaultCardCover(uploadPath, assetsDir)).toBe('exists');
    expect(readFileSync(target, 'utf8')).toBe('existing');
  });

  it('源图缺失 → source-missing（不抛错不阻断启动）', () => {
    const root = makeTmp();
    expect(ensureDefaultCardCover(path.join(root, 'uploads'), path.join(root, 'assets'))).toBe(
      'source-missing',
    );
  });
});
