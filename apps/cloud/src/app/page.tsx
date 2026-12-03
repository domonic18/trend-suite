import Link from 'next/link'
import { Bot, LineChart, MousePointerClick, Video } from 'lucide-react'
import { routes } from '@/lib/routes'

const FEATURES = [
  {
    icon: Video,
    title: '视频转教材',
    desc: '上传授课视频，自动完成转写、关键帧与内容理解。',
  },
  {
    icon: Bot,
    title: 'Agent 全程协作',
    desc: '从大纲到正文、课件、练习逐步生成，过程与决策实时可见。',
  },
  {
    icon: LineChart,
    title: '行情图示内置',
    desc: 'K 线与行情图示随教学内容自动绘制。',
  },
  {
    icon: MousePointerClick,
    title: '交互课件',
    desc: '测验、计算器等互动组件随教材生成，即点即用。',
  },
]

/**
 * 门户首页：产品落地页（与登录页同一品牌语言——深蓝渐变 + 光斑）。
 * 面向访客讲产品价值；教师从这里的 CTA 进生产工作台。
 */
export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-soft">
      <section
        className="text-white"
        style={{
          background: `radial-gradient(circle at 18% 18%, rgba(37, 99, 235, 0.22), transparent 42%),
    radial-gradient(circle at 82% 76%, rgba(15, 157, 118, 0.12), transparent 38%),
    linear-gradient(160deg, #11203d, #1d3b74)`,
        }}
      >
        <header className="mx-auto flex max-w-[1080px] items-center justify-between px-6 py-5">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 place-items-center rounded-lg bg-white/12 text-lg font-bold">
              趋
            </div>
            <span className="text-[15.5px] font-semibold">趋势课程</span>
          </div>
          <Link
            href={routes.login}
            className="text-[13.5px] text-[#c3d4f2] transition hover:text-white"
          >
            登录工作台
          </Link>
        </header>

        <div className="mx-auto flex max-w-[780px] flex-col items-center px-6 pb-24 pt-16 text-center">
          <h1 className="max-w-[26ch] text-[32px] font-bold leading-[1.35] sm:text-[40px]">
            把一支授课视频，变成一套完整教材
          </h1>
          <p className="mt-5 max-w-[54ch] text-[15px] leading-[1.9] text-[#b7c8e8]">
            上传授课视频，制作 Agent 自动完成转写与理解，生成课程大纲、教材正文、交互课件与练习——每一步都在工作台可见、可改。
          </p>
          <Link
            href={routes.login}
            className="mt-9 rounded-lg bg-white px-7 py-3 text-[14.5px] font-medium text-[#16305f] shadow-lg transition hover:bg-[#eef4ff]"
          >
            进入生产工作台
          </Link>
        </div>
      </section>

      <section className="mx-auto w-full max-w-[1080px] px-6 py-16">
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(230px,1fr))]">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="rounded-xl border border-black/10 bg-white p-6"
            >
              <feature.icon className="size-6 text-primary" strokeWidth={1.6} aria-hidden="true" />
              <h3 className="mt-3.5 text-[15.5px] font-semibold">{feature.title}</h3>
              <p className="mt-1.5 text-[13px] leading-[1.8] text-mut">{feature.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="mt-auto border-t border-black/10 py-8 text-center text-[12.5px] text-mut">
        © {new Date().getFullYear()} 趋势课程
      </footer>
    </div>
  )
}
