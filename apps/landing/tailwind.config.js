/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        // 全站无衬线：系统字体栈优先（SF Pro / PingFang / MiSans），
        // 不加载任何外部字体（中国网络环境不可达），零 FOUT。
        sans: [
          'system-ui',
          '-apple-system',
          '"SF Pro Text"',
          'PingFang SC',
          '"MiSans"',
          '"HarmonyOS Sans SC"',
          'Microsoft YaHei',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
        // 等宽只承担编号、公式、状态码等机器语汇，与系统字体形成质感对撞。
        mono: ['ui-monospace', '"SF Mono"', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        // 纯白 × 苹果浅灰 × 近黑 × 科技蓝——现代、克制、可信
        canvas: {
          DEFAULT: '#FFFFFF',
          deep: '#F5F5F7',
          card: '#FFFFFF',
          border: 'rgba(0, 0, 0, 0.08)',
        },
        ink: {
          DEFAULT: '#1D1D1F',
          soft: '#424245',
          muted: '#86868B',
        },
        accent: {
          DEFAULT: '#0071E3',
          light: '#0077ED',
          tint: '#EAF3FF',
        },
        signal: {
          DEFAULT: '#059669',
          soft: '#E7F6EF',
        },
      },
      boxShadow: {
        // 干净的低透明度中性影：层次靠模糊不靠颜色
        card: '0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 24px -8px rgba(0, 0, 0, 0.08)',
        'card-lg': '0 2px 4px rgba(0, 0, 0, 0.04), 0 24px 48px -12px rgba(0, 0, 0, 0.12)',
      },
    },
  },
  plugins: [],
};
