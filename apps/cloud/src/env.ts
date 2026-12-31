import { z } from 'zod'

/**
 * 环境变量校验与出口（arch/01 §4.3）：全应用唯一读取点。
 * 惰性校验——`next build` 会加载路由模块，构建期不该因缺 DATABASE_URL 而失败。
 */
const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL 未设置'),
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().positive().default(3940),
  // 媒体存储（arch/05 §3.2）：生产定案 cos，local 仅开发测试。
  MEDIA_STORAGE: z.enum(['local', 'cos']).default('local'),
  MEDIA_LOCAL_DIR: z.string().min(1).optional(),
  // 直传凭据签名密钥：绑定素材 + 字节数 + 摘要 + 有效期（arch/05 §3.1）。
  MEDIA_UPLOAD_SECRET: z.string().min(16, 'MEDIA_UPLOAD_SECRET 至少 16 个字符').optional(),
  PIPELINE_MAX_SOURCE_SECONDS: z.coerce.number().int().positive().default(14400),
  FFPROBE_PATH: z.string().min(1).default('ffprobe'),
  // 加工流水线（arch/05 §3.4–§3.7）
  FFMPEG_PATH: z.string().min(1).default('ffmpeg'),
  // 转码/抽帧的临时工作区（容器内 /data，本地 workspace/pipeline）。
  PIPELINE_WORK_DIR: z.string().min(1).optional(),
  // 加工工作区剩余磁盘守卫：低于此值拒接新任务（非 local 环境生效，默认 3GiB）。
  PIPELINE_MIN_FREE_BYTES: z.coerce.number().int().nonnegative().default(3 * 1024 ** 3),
  PIPELINE_FFMPEG_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
  // ASR 分块时长：MiniMax 单条上限 500 秒，留 20 秒余量。
  PIPELINE_CHUNK_SECONDS: z.coerce.number().int().positive().max(480).default(480),
  PIPELINE_ASR_CONCURRENCY: z.coerce.number().int().positive().max(8).default(2),
  // 关键帧采样间隔（arch/05 §3.6：场景检测 + 1 帧/15s）与数量上限。
  PIPELINE_FRAME_INTERVAL_SECONDS: z.coerce.number().int().positive().default(15),
  PIPELINE_MAX_FRAMES: z.coerce.number().int().positive().default(240),
  // 凭据加密密钥（家族同款 ai-invest 命名；base64url 编码的 32 字节）：
  // 模型条目密钥用它 AES-GCM 封装（arch/07 §9），一经使用不可更换。
  CREDENTIAL_ENCRYPTION_KEY: z.string().min(1).optional(),
  // 对象存储 COS（arch/05 §3.2）：服务端读写走内网端点，预签名走浏览器可达的公网端点。
  // COS_PUBLIC_ENDPOINT 缺省按 region 推导 https://cos.<region>.myqcloud.com。
  COS_BUCKET: z.string().min(1).optional(),
  COS_REGION: z.string().min(1).optional(),
  COS_ENDPOINT: z.string().min(1).optional(),
  /** 浏览器可达的公网端点（预签名地址用）；缺省按 region 推导。 */
  COS_PUBLIC_ENDPOINT: z.string().url().optional(),
  COS_SECRET_ID: z.string().min(1).optional(),
  COS_SECRET_KEY: z.string().min(1).optional(),
  // 行情源基址（arch/06 §5）：默认腾讯前复权端点，测试注入 mock 源时改写。
  MARKET_QUOTES_BASE_URL: z.string().url().default('https://web.ifzq.gtimg.cn'),
  // 对外 /v1/mcp 服务端按 API 令牌每分钟限流（arch/02 §15）。
  RATE_LIMIT_MCP_PER_MINUTE: z.coerce.number().int().positive().default(120),
  // 模型调用非流式超时（毫秒）：推理型模型单次要吐 1–3 万 token，默认 300s。
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  // 节级 Agent 的上下文窗口（token 估算口径，见 agent-runtime/tokens.ts）：历史预算按它留余量。
  SECTION_CONTEXT_WINDOW: z.coerce.number().int().positive().default(128_000),
  // 页版车道的「眼睛」（arch/06 §14）：Chromium 可执行文件路径。运行镜像装 chromium 包，
  // 这里指到它的二进制；本机开发不装也能跑——缺省时用 playwright-core 自己的浏览器注册表。
  DECK_BROWSER_PATH: z.string().min(1).optional(),
  // 对话车道的上下文窗口（同口径）：checkpointer 里的历史按它做压缩预算。
  CHAT_CONTEXT_WINDOW: z.coerce.number().int().positive().default(128_000),
  // 预算硬停（arch/05 §14）：生产端当日 token 总量上限，0/未配置 = 不限。
  AI_TOKEN_BUDGET_DAILY: z.coerce.number().int().nonnegative().default(0),
  // worker 僵尸任务回收阈值（秒）；验收测试可注入缩小值。
  WORKER_RECLAIM_STALE_SECS: z.coerce.number().int().positive().default(120),
  // worker 停滞自愈阈值（毫秒）：未配置时用 stall.ts 的 DEFAULT_STALL_TIMEOUT_MS。
  WORKER_STALL_TIMEOUT_MS: z.coerce.number().int().positive().optional(),
})

/** 集中校验的正当例外（保持直读，勿收编）：
 *  - `src/worker.ts` 的 APP_ROLE：进程自举在 getEnv 之前，且 getEnv 会强制校验 DATABASE_URL；
 *  - `/health` 与 BuildInfo 的 APP_ / NEXT_PUBLIC_ 前缀变量：构建期注入；
 *  - `content/quotes/client.ts` 的 MARKET_QUOTES_BASE_URL：直读用于探测「显式设置」
 *    （getEnv 解析后默认值与显式值不可区分），探测后仍走 getEnv 兜底。 */

export type AppEnv = z.infer<typeof envSchema>

let cached: AppEnv | undefined

export function getEnv(): AppEnv {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const where = issue?.path.join('.') ?? 'env'
      throw new Error(`环境变量不合法（${where}）：${issue?.message ?? '未知'}`)
    }
    cached = parsed.data
  }
  return cached
}
