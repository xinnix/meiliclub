/// <reference types="vite/client" />

/* uqrcodejs 4.x 无类型声明：仅用到 data/make/size/getDrawModules（store/bound 券码）。
   getDrawModules() 返回绘制指令（area 背景 + tile 黑色模块，像素坐标按 size 计）。 */
declare module 'uqrcodejs' {
  export default class UQRCode {
    data: string
    size: number
    make(): void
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
