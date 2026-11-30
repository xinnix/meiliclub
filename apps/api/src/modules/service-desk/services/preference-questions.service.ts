import { Injectable } from '@nestjs/common';
import {
  PREFERENCE_QUESTIONS_SETTING_KEY,
  PreferenceQuestionDef,
  PreferenceQuestionsDoc,
  PreferenceQuestionsDocSchema,
  resolvePreferenceQuestions,
} from '@meiliclub/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';

/**
 * 小程序偏好题目配置（SystemSetting key=MINIAPP_PREFERENCE_QUESTIONS，value=JSON 文档）。
 *
 * 读路径走 SettingsService 内存缓存（同步 get，写入后 reload 热生效）；
 * DB 空/坏 JSON/不合法文档 → resolvePreferenceQuestions 回落 DEFAULT_PREFERENCE_QUESTIONS。
 */
@Injectable()
export class PreferenceQuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** C 端启用题集（保序，只含 enabled=true；无配置/坏配置 = 出厂默认全启用） */
  getEnabledQuestions(): PreferenceQuestionDef[] {
    return resolvePreferenceQuestions(this.readParsed()).filter((q) => q.enabled);
  }

  /** 管理端回显：读原始 doc（含禁用题）；无值/解析失败/不合法返回 null */
  async getDoc(): Promise<{ doc: PreferenceQuestionsDoc | null }> {
    const parsed = this.readParsed();
    if (parsed === undefined) return { doc: null };
    const result = PreferenceQuestionsDocSchema.safeParse(parsed);
    return { doc: result.success ? result.data : null };
  }

  /** 管理端保存（防脏 parse）+ 缓存热生效 */
  async saveDoc(doc: PreferenceQuestionsDoc): Promise<void> {
    const value = JSON.stringify(PreferenceQuestionsDocSchema.parse(doc));
    await this.prisma.systemSetting.upsert({
      where: { key: PREFERENCE_QUESTIONS_SETTING_KEY },
      update: { value, group: 'rules' },
      create: {
        key: PREFERENCE_QUESTIONS_SETTING_KEY,
        value,
        group: 'rules',
        isSecret: false,
      },
    });
    await this.settings.reload();
  }

  /** 读缓存原始串 → JSON.parse；无值/坏 JSON 返回 undefined（resolve 走出厂默认，getDoc 返回 null） */
  private readParsed(): unknown {
    const raw = this.settings.get(PREFERENCE_QUESTIONS_SETTING_KEY);
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
}
