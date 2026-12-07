/**
 * uqrcodejs（uQRCode v4）无官方类型声明：按本项目用到的 API 收窄声明。
 * 完整能力见 node_modules/uqrcodejs/README.md。
 */
declare module 'uqrcodejs' {
  export default class UQRCode {
    /** 二维码内容（到店券 = 订单号.HMAC 短签 token） */
    data: string
    /** 画布边长（必须与 canvas 样式宽高一致，px） */
    size: number
    /** 白边（px） */
    margin: number
    /** uni.createCanvasContext 返回的上下文 */
    canvasContext: unknown
    /** 生成二维码矩阵 */
    make(): void
    /** 绘制到 canvasContext */
    drawCanvas(): void
  }
}
