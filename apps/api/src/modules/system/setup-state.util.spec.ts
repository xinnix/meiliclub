import { describe, expect, it, vi } from 'vitest';
import { SETUP_WIZARD_STATE_KEY } from '@meiliclub/shared';
import { readSetupState, writeSetupState } from './setup-state.util';

describe('setup-state.util', () => {
  it('readSetupState：缺省/损坏 JSON 回落空状态', () => {
    expect(readSetupState({ get: () => undefined })).toEqual({ manualConfirmed: {}, skipped: {} });
    expect(readSetupState({ get: () => '{bad json' })).toEqual({
      manualConfirmed: {},
      skipped: {},
    });
  });

  it('readSetupState：解析有效状态 JSON', () => {
    const state = readSetupState({
      get: (key) =>
        key === SETUP_WIZARD_STATE_KEY
          ? JSON.stringify({
              manualConfirmed: { 'wecom.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'u1' } },
            })
          : undefined,
    });
    expect(state.manualConfirmed['wecom.manual'].byId).toBe('u1');
    expect(state.skipped).toEqual({});
  });

  it('writeSetupState：直接 upsert SystemSetting（绕开 setMany 白名单）并 reload 缓存', async () => {
    const upsert = vi.fn(async () => ({}));
    const reload = vi.fn(async () => undefined);
    const state = {
      manualConfirmed: { 'itemcode.manual': { at: '2026-12-24T00:00:00.000Z', byId: 'u1' } },
      skipped: {},
      updatedAt: '2026-12-24T00:00:00.000Z',
    };
    await writeSetupState({ systemSetting: { upsert } }, { reload }, state);
    expect(upsert).toHaveBeenCalledTimes(1);
    const args = (upsert.mock.calls[0] as any)[0];
    expect(args.where).toEqual({ key: SETUP_WIZARD_STATE_KEY });
    expect(args.create.key).toBe(SETUP_WIZARD_STATE_KEY);
    expect(args.create.group).toBe('base');
    expect(args.create.isSecret).toBe(false);
    expect(JSON.parse(args.update.value).manualConfirmed['itemcode.manual'].byId).toBe('u1');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
