const icon = (paths: React.ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-5 w-5"
    aria-hidden
  >
    {paths}
  </svg>
);

const COMMITMENTS = [
  {
    title: '授权透明',
    desc: '每一条记忆，都建立在顾客的明确授权之上。',
    icon: icon(
      <>
        <path d="M12 3.5 5 6.2v5.05c0 4.6 2.97 8.2 7 9.75 4.03-1.55 7-5.15 7-9.75V6.2L12 3.5Z" />
        <path d="m9.25 12 2 2 3.5-4" />
      </>,
    ),
  },
  {
    title: '归属清晰',
    desc: '谁的数据、谁能用、怎么用，边界写得清清楚楚。',
    icon: icon(
      <>
        <path d="M13.75 4.5H8A1.5 1.5 0 0 0 6.5 6v12A1.5 1.5 0 0 0 8 19.5h8a1.5 1.5 0 0 0 1.5-1.5V8.25L13.75 4.5Z" />
        <path d="M13.75 4.5v3.75h3.75" />
        <path d="M9.5 13h5M9.5 16h5" />
      </>,
    ),
  },
  {
    title: '记忆可查看、可修正',
    desc: 'AI 记住了什么，顾客看得到；记错了，改得了。',
    icon: icon(
      <>
        <path d="m16.75 4.75 2.5 2.5L8.5 18 5 19l1-3.5L16.75 4.75Z" />
        <path d="m14.75 6.75 2.5 2.5" />
      </>,
    ),
  },
  {
    title: '随时可退出',
    desc: '授权随时收回，记忆随时清空，不设任何障碍。',
    icon: icon(
      <>
        <path d="M12 9V6a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 3 6v12a1.5 1.5 0 0 0 1.5 1.5h6A1.5 1.5 0 0 0 12 18v-3" />
        <path d="M21 12H9" />
        <path d="m18 9 3 3-3 3" />
      </>,
    ),
  },
  {
    title: '发送由人确认',
    desc: '每一条到达顾客的消息，都经过人的确认。',
    icon: icon(
      <>
        <path d="M12 20.25c4.97 0 9-3.694 9-8.25s-4.03-8.25-9-8.25S3 7.444 3 12c0 2.104.859 4.023 2.273 5.48.432.447.74 1.04.586 1.641a4.483 4.483 0 0 1-.923 1.785A5.969 5.969 0 0 0 6 21c1.282 0 2.47-.402 3.445-1.087.81.22 1.668.337 2.555.337Z" />
        <path d="m9 12 2.25 2.25 3.75-4.5" />
      </>,
    ),
  },
];

export default function TrustSection() {
  return (
    <section id="trust" className="border-t border-gray-100 bg-white py-24 md:py-32">
      <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
        <p className="font-mono text-xs tracking-[0.2em] text-gray-500">05 / 边界</p>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-gray-950 md:text-4xl">
          能力越强，边界越要清楚。
        </h2>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {COMMITMENTS.map((c) => (
            <div key={c.title} className="rounded-xl border border-gray-200 p-6">
              <div className="text-brand-600">{c.icon}</div>
              <h3 className="mt-4 text-base font-semibold text-gray-950">{c.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-gray-600">{c.desc}</p>
            </div>
          ))}

          {/* 第六格：这段话是所有边界条款的底色 */}
          <div className="flex flex-col justify-between gap-6 rounded-xl bg-night-950 p-6">
            <p className="text-xs tracking-[0.2em] text-brand-300/80">我们的红线</p>
            <p className="font-serif text-2xl leading-snug text-white">
              「我们不做更高效的骚扰。」
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
