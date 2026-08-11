# 测试基线

验证分为三层：

- Vitest 覆盖 v2 schema、native 文本解析/导出、chart/bpm/track/lane/tap/hold/flick/skyarea 命令、BPM 至少两位小数且 micro-BPM 无损往返、Rational 分数/小数精确解析与 128 分母紧凑显示、整数毫秒/安全整数/尾部加法边界、未知行保留、Windows 直接子文件与大小写冲突、便携 chart 集合完全匹配、16/64 MiB 浏览器限制、FIFO 写入及失败恢复、autosave 存储异常、独立音频 load/play generation、规范化 seek、播放/手势历史保护，以及原有波形、瞬态、Tap Tempo、时间轴、Perspective、循环时钟、按键音/节拍器和 1k/10k/30k 压力覆盖。
- 性能回归额外验证逐帧播放位置不会通知低频 editor store，并对 1k、10k、30k 合成对象运行循环按键音压力测试。测试通过属性访问计数约束每 25 ms 窗口只能访问二分命中的局部事件与活动持久区间，避免用易受机器波动影响的严格墙钟阈值判断算法复杂度。
- Playwright 使用仓库内合成 `.spc`、带已知脉冲的 WAV 和原创最小图片覆盖既有完整编辑流程，并额外验证同名音频替换不会停在解码状态、播放中导入曲绘会先暂停并保存新引用、文本输入 Ctrl+Z 不触发全局历史、当前时间 Enter/blur 提交与 Escape 取消、播放中 Delete/Undo 不修改选区或谱面、脏工程便携导入的取消/确认，以及解析失败不破坏已载入音频和播放能力。
- `pnpm test:perf` 在 Vite 开发构建中启用 React Profiler 和 Canvas 计时探针。普通播放必须只提交 Perspective、DOM 播放头和时间读数，Inspector、工具栏静态区、工程操作区及时间轴 Canvas 保持零提交；连续跟随要求 Canvas 重画 P95 小于 8 ms、每秒累计占用小于 250 ms。探针默认关闭，不进入生产运行路径。
- Cargo 测试验证全新工程目录创建、按 manifest 加载、`.spc` 明文原子保存、音频/曲绘资源冲突与覆盖、路径遍历防护、Windows 保留名/大小写冲突、manifest/payload 集合一致、canonical 越界和文本大小限制。
- AppData 测试覆盖版本化偏好 schema、浏览器/桌面 adapter、固定 IPC kind、写入失败后的 FIFO 恢复、一次性 localStorage 迁移、复读校验、损坏目标不覆盖、1/64 MiB 限制和并发原子写入；日志只允许固定事件描述，不包含谱面正文或资源内容。
- 视觉回归强制 Canvas renderer 并关闭动画，保存欢迎页、工程对话框、空编辑器、完整编辑器、选中 SkyArea、视图弹层、About、错误态和 1024×768 紧凑工作区九个 Windows Chromium 基线；允许不超过 1000 个抗锯齿像素差，避免字体/SVG 栅格化抖动掩盖结构变化。

当前 TypeScript 回归还覆盖重构后的职责边界：四个 Zustand slice 共用唯一历史入口且会话 slice 不改变 bundle/dirty/history；core ID 不访问 Web Crypto 且固定时间/随机源下仍保持进程内唯一；播放时钟、音乐源、按键音调度和解码/波形回退可独立测试；时间轴命中几何与 Canvas 渲染解耦；Perspective 框选注册表支持同一对象的多个屏幕多边形，动态对象渲染器不直接依赖 Zustand。`noUnusedLocals` 与 `noUnusedParameters` 进入正式 TypeScript 构建门禁。完整 Playwright 继续作为 Pixi 图层顺序、pointer capture、自动跟随、Tooltip、Escape 取消和“一次手势一条历史”的跨模块验收。

用户提供的真实 `chart.txt` 只用于研究，不复制进仓库。

## 命令

```powershell
pnpm test
pnpm build
pnpm test:e2e
pnpm test:perf
pnpm release:check
pnpm release:smoke
cargo test --manifest-path src-tauri/Cargo.toml
```

当前环境最近一次验证为 24 个 Vitest 文件、182 项 TypeScript 测试、单 worker 下 29 项 Playwright Chromium 流程和 14 项 Rust 测试；Inspector 批量编辑与人工定时命令均保持“无变化无历史”，同名资源替换不制造空历史，全局偏好不进入 bundle/dirty/history。GPU 性能基准仍是后续工作。
