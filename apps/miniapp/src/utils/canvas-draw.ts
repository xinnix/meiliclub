/**
 * canvas 2d（type="2d" 节点）绘制工具。
 * 旧 uni.createCanvasContext 在本版 uni-h5 上 H5 端不落墨（draw 回调完成但像素为空），
 * mp-weixin 亦推荐新 API；这里统一走 SelectorQuery 拿节点，H5 与 mp-weixin 通用。
 * 页面模板需写 <canvas id="xxx" type="2d" />（H5 忽略 type，mp-weixin 依赖它）。
 *
 * 坐标约定（两端一致）：draw 回调坐标系 = **CSS 像素**，w/h 为 CSS 尺寸，
 * 字号/线宽/间距直接写 CSS 值，与 dpr 无关。
 * - H5：uni-h5 canvas 组件的 2d context 是代理实现，坐标即 CSS 像素，组件内部
 *   已按 dpr 放大 backing（标定实验：画 CSS 坐标输出 1:1 正确、清晰 3x）。
 *   不可给 canvas.width 赋值、不可 scale —— 物理坐标会出代理缓冲界被裁剪。
 * - 小程序：canvas 2d 节点需自管 backing（width = css × dpr）后 scale(dpr)。
 *
 * 节点未挂载/布局未就绪时（首帧 v-if 树 + 延迟调用常见）自动重试数次。
 */
import { getCurrentInstance } from 'vue'

const MAX_ATTEMPTS = 5
const RETRY_DELAY_MS = 150

export function withCanvas2d(
  selector: string,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) => void,
  onFail?: () => void,
): void {
  const instance = getCurrentInstance()
  let attempts = 0
  const queryOnce = () => {
    const query = uni.createSelectorQuery()
    const proxy = instance?.proxy
    if (proxy) query.in(proxy as never)
    query
      .select(selector)
      // uni-h5 的 fields 回调把尺寸平铺在 res 上（res.width/height，无 res.size 包装）
      .fields({ node: true, size: true }, (res: any) => {
        const canvas = res?.node as HTMLCanvasElement | undefined
        const cssW =
          (res?.width as number) ||
          (res?.size?.width as number) ||
          (canvas?.clientWidth as number) ||
          0
        const cssH =
          (res?.height as number) ||
          (res?.size?.height as number) ||
          (canvas?.clientHeight as number) ||
          0
        if (!canvas || !cssW || !cssH) {
          if (attempts++ < MAX_ATTEMPTS) {
            setTimeout(queryOnce, RETRY_DELAY_MS)
          } else {
            onFail?.()
          }
          return
        }
        try {
          // #ifdef H5
          draw(canvas.getContext('2d') as CanvasRenderingContext2D, cssW, cssH, 1)
          // #endif
          // #ifndef H5
          const dpr = ((uni.getSystemInfoSync().pixelRatio as number) || 2) as number
          canvas.width = Math.round(cssW * dpr)
          canvas.height = Math.round(cssH * dpr)
          const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.scale(dpr, dpr)
          draw(ctx, cssW, cssH, dpr)
          // #endif
        } catch {
          onFail?.()
        }
      })
      .exec()
  }
  queryOnce()
}
