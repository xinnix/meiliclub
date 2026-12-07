/// <reference types="vite/client" />

/* uqrcodejs 4.x 无类型声明。两种用法：
   1) McQrCode：data/size/margin + make() + canvasContext/drawCanvas()（旧式 canvas 上下文自绘）
   2) 测肤/门店页：data/size + make() + getDrawModules()（返回绘制指令，area 背景 + tile 模块） */
declare module 'uqrcodejs' {
  export default class UQRCode {
    data: string
    size: number
    margin: number
    canvasContext: unknown
    make(): void
    drawCanvas(): void
    getDrawModules(): Array<{
      type: string
      color?: string
      destX: number
      destY: number
      destWidth: number
      destHeight: number
    }>
  }
}
