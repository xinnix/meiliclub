import { Injectable } from '@nestjs/common';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class WecomConfigService extends BaseService<'wecomConfig'> {
  constructor(prisma: PrismaService) {
    super(prisma, 'wecomConfig');
  }

  maskSecret(config: any): any {
    if (!config) return config;
    return {
      ...config,
      encodingAESKey: this.maskValue(config.encodingAESKey),
    };
  }

  maskSecrets(configs: any[]): any[] {
    return configs.map((c) => this.maskSecret(c));
  }

  private maskValue(value: string): string {
    if (!value || value.length <= 4) return '****';
    return `${value.slice(0, 4)}****`;
  }
}
