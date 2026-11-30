import { Injectable } from '@nestjs/common';
import type { Product } from '@meiliclub/database';
import { PrismaService } from '../../../prisma/prisma.service';

/** 会话持久化的精简上下文引用（session.contextRef / message.contextRef 存这个形状） */
export interface MallContextRef {
  type: 'product';
  slug: string;
  productId?: string;
  name?: string;
  priceFen?: number;
}

/** 回给前端的展示头 */
export interface MallContextDisplay {
  type: 'product';
  slug: string;
  name: string;
  coverImage: string | null;
  priceFen: number;
}

/**
 * 商品页上下文 Provider（S4 ContextProvider 注册表 v1 唯一实现）：
 * - 只接受 slug，服务端查库校验（status=ACTIVE 且未删）——绝不接受客户端传来的商品文案（红线 9 数据主权）
 * - buildPromptSection 产出确定性段落注入 prompt；display 供前端渲染头；检索增强 v1 只拼商品名进 query
 */
@Injectable()
export class ProductContextProvider {
  constructor(private readonly prisma: PrismaService) {}

  /** slug → 上下文；非法/下架/删除返回 null（调用方转 400） */
  async resolve(slug: string): Promise<{ ref: MallContextRef; product: Product } | null> {
    if (!slug || slug.length > 200) return null;
    const product = await this.prisma.product.findUnique({ where: { slug } });
    if (!product || product.status !== 'ACTIVE' || product.deletedAt) return null;
    return {
      ref: {
        type: 'product',
        slug: product.slug,
        productId: product.id,
        name: product.name,
        priceFen: product.priceFen,
      },
      product,
    };
  }

  display(ref: MallContextRef): MallContextDisplay {
    return {
      type: 'product',
      slug: ref.slug,
      name: ref.name ?? ref.slug,
      coverImage: null, // 封面由前端经商品详情接口自行补全；此处仅承载名称/价格锚点
      priceFen: ref.priceFen ?? 0,
    };
  }

  /** 注入 prompt 的确定性段落（服务端权威数据，禁 LLM 编造） */
  buildPromptSection(product: Product): string {
    const lines = [`- 商品名称：${product.name}`];
    lines.push(`- 价格：${(product.priceFen / 100).toFixed(2)} 元`);
    if (product.shortDescription) lines.push(`- 简介：${product.shortDescription}`);
    if (product.trialDays) lines.push(`- 试用/体验期：${product.trialDays} 天`);
    lines.push('- 仅推荐该商品及目录内商品；与该商品无关的问题按通用导购处理');
    return lines.join('\n');
  }

  /** 检索增强（v1）：商品名拼进检索 query；mainSku 字段级加权后置 */
  retrievalHint(ref: MallContextRef): string {
    return ref.name ?? ref.slug;
  }

  /** 快捷追问（v1 静态模板；后续可从商品作用域知识条目标题生成） */
  quickQuestions(ref: MallContextRef): string[] {
    const name = ref.name ?? '这个商品';
    return [`「${name}」适合什么场景？`, '现在有优惠吗？', '怎么发货？'];
  }
}
