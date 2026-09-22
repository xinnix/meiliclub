/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      fontFamily: {
        // 无衬线：西文若装有人文字体则优先，中文回退系统黑体。
        // 不加载任何外部字体（中国网络环境不可达），见 globals.css 同款决策。
        sans: [
          '"Plus Jakarta Sans"',
          'PingFang SC',
          'Microsoft YaHei',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        // 衬线承担本页大部分编辑气质：标题、引文、模块文案。系统宋体栈，零外部加载。
        serif: ['Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', 'Georgia', 'serif'],
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SF Mono',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        // 羊皮纸 × 浓咖啡 × 橄榄绿 × 赤陶——温润纸感的编辑版式
        parchment: {
          DEFAULT: '#FAF7F2',
          deep: '#F3EDE2',
          card: '#FFFFFF',
          border: 'rgba(45, 35, 25, 0.09)',
        },
        espresso: {
          DEFAULT: '#1E1915',
          soft: '#38312B',
          muted: '#756A60',
        },
        olive: {
          DEFAULT: '#2D4A3E',
          light: '#3C5E50',
          tint: '#E8EFEA',
        },
        terracotta: {
          DEFAULT: '#C86D51',
          soft: '#FAF0EB',
        },
        amber: '#D97706',
        ochre: '#B88346',
      },
      borderRadius: {
        pebble: '28px',
        'pebble-lg': '36px',
        'pebble-sm': '18px',
      },
    },
  },
  plugins: [],
};
