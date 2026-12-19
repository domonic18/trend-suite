import { LoginForm } from '@/features/accounts/ui/LoginForm'

export const metadata = { title: '登录' }

/** 登录页：品牌侧栏（恒深色装饰面）+ 登录表单。不挂 data-wb-theme，天然浅色。
 *  手机档（<md）侧栏隐藏、表单单列居中。 */
export default function LoginPage() {
  return (
    <main className="grid min-h-dvh grid-cols-1 md:grid-cols-[1.1fr_0.9fr]">
      <aside
        className="flex flex-col px-[52px] py-[56px] text-[#dbe7fb] max-md:hidden"
        style={{
          background: `radial-gradient(circle at 18% 18%, rgba(37, 99, 235, 0.22), transparent 42%),
    radial-gradient(circle at 82% 76%, rgba(15, 157, 118, 0.12), transparent 38%),
    linear-gradient(160deg, #11203d, #1d3b74)`,
        }}
      >
        <div className="grid size-14 place-items-center rounded-xl bg-white/12 text-2xl font-bold text-white">
          趋
        </div>
        <h2 className="mt-[26px] mb-2 text-2xl font-[650] text-white">趋势课程</h2>
        <p className="max-w-[40ch] text-[13.5px] leading-[1.8] text-[#9db4dd]">
          与制作 Agent 协作，把授课视频做成完整教材。
        </p>
        <ul className="mt-[18px] list-none p-0 text-[13px] leading-[2.1] text-[#b9c6e4]">
          <li className="before:mr-[10px] before:text-[#6f9bff] before:content-['—']">
            上传视频，自动转写与内容理解
          </li>
          <li className="before:mr-[10px] before:text-[#6f9bff] before:content-['—']">
            大纲、正文、课件、练习一站生成
          </li>
          <li className="before:mr-[10px] before:text-[#6f9bff] before:content-['—']">
            生成过程透明，随时可审可改
          </li>
        </ul>
      </aside>
      <section className="flex flex-col justify-center bg-soft px-5 py-12 md:px-[56px]">
        <LoginForm />
      </section>
    </main>
  )
}
