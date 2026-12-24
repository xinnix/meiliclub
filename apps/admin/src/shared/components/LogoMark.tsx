import logoMark from '../../assets/logo-mark.png';

/**
 * 品牌标：浅紫圆形底 + 紫色四角星。
 */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <img
      src={logoMark}
      width={size}
      height={size}
      alt="美丽俱乐部"
      style={{ flexShrink: 0, display: 'block' }}
    />
  );
}
