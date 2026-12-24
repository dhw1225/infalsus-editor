# 试玩验证

测试使用合成谱、合成输入、静音 WAV 和编辑器已有反馈资源。测试工程不需要安装游戏，不读玩家存档或游戏音乐。所有视觉基线为本项目自身的画面。[操作指南](playtest-user-guide.md)和[证据表](playtest-mechanics.md)分别说明如何操作及每项规则的来历。

## 本次验收 · 2026-12-25 UTC+8

| 命令 | 结果 |
| --- | --- |
| `pnpm test` | 44 个文件，888 项通过 |
| `pnpm build` | TypeScript 与 Vite 生产构建通过 |
| `pnpm test:e2e --workers=1` | 102 项通过，用时 5.6 分钟，含编辑器与试玩流程、布局、截图和开发版性能用例 |
| `pnpm test:perf` | 原编辑器 2 项通过。10k 跟随 127 帧，场景、绘制调用、时间轴 P95 依次为 3.50、6.50、1.80 ms |
| `pnpm test:perf:playtest` | 4 项纯内核压力用例与 2 项浏览器性能用例通过 |
| `pnpm test:perf:production` | Chromium、Edge、SwiftShader 各 10k 与 30k 两种负载，6 项通过 |
| `pnpm release:check` | 版本和桌面发布配置一致 |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 14 项通过 |
| `pnpm tauri build --no-bundle` | 生成 Windows x64 独立程序，检查 PE 头和应用标识。未打安装包 |
| `git diff --check` | 当前改动与完整里程碑累计差异均通过 |

独立重跑性能命令时，浏览器性能用例与常规 E2E 存在重合。表内不将不同命令的计数加总。Rust 测试的增量缓存无法建立硬链接，编译器改为复制文件。链接器还提示正在生成导入库和导出表。偏好损坏和应用数据写入被拒的测试会主动模拟失败，验证程序告警和降级行为。硬件检查的条件和限制列在下方。

## 如何复测

在 Windows 仓库根目录依次运行。建议关闭同端口开发服务器，避免外部构建或热更新改变页面时序。Playwright 在没有现存开发服务时自行启动本地 Vite，使用 127.0.0.1、关闭文件监听和热更新，结束后释放服务。

```powershell
pnpm test
pnpm build
pnpm test:e2e --workers=1
pnpm test:perf
pnpm test:perf:playtest
pnpm test:perf:production
pnpm release:check
cargo test --manifest-path src-tauri/Cargo.toml
pnpm tauri build --no-bundle
git diff --check
```

单独定位问题时可以运行以下子集。生产性能比较需要刚构建的 dist 与完整 Chromium，Windows 另使用已装 Edge。常规浏览器 E2E 会包含开发版性能检查。

```powershell
pnpm exec vitest run tests/playtest-
pnpm test:e2e e2e/playtest.spec.ts --workers=1
pnpm test:e2e e2e/playtest-layout.spec.ts e2e/playtest-visual.spec.ts --workers=1
pnpm exec vitest run --config vitest.playtest-perf.config.ts
```

## 用例索引

| 文件 | 需要防止的回归 |
| --- | --- |
| [编译和采样](../tests/playtest-compile.test.ts) | 按起点 BPM 使用精确间隔、249.99 分界、多次变速、2 ms 尾余量、极短持续段、片段截取、原 ID、非法值和计分点上限 |
| [地面](../tests/playtest-ground.test.ts) | 双侧窗界内外一微秒、提前 Bad 与未判、六轨及全部合法宽度、叠键顺序、同刻松按、换指、断续、漏头、共享 Hold 与 Tap 转接 |
| [Flick](../tests/playtest-flick.test.ts) | 同向及反向、短距离、静止、扫过整个目标、边缘接触、可复用与反转、设备与谱时差异、采样稀疏、批量到达、迟到回退 |
| [Field](../tests/playtest-sky.test.ts) | 首次接入、边缘移动经过静止指针、独立 easing、几何容差、安全耗尽与强制期边界、跨多个状态周期、邻接与并发、区间内进入和结束 |
| [回放和计分](../tests/playtest-replay.test.ts) | 多帧率、卡顿、乱序、不同规则版本、混合辅助补偿、通关槽临界符号、公开分数算例、时间统计与轨迹 |
| [设备](../tests/playtest-devices.test.ts)和[运行器](../tests/playtest-devices-runner.test.ts) | 输出时间戳与降级、偏移方向、时钟抖动、静默预滚、音乐起止、按键音静音阈值、恢复准备、锁定失败、连续重试、偏好迁移与异常恢复 |
| [表现](../tests/playtest-presentation.test.ts)和[几何](../tests/playtest-geometry.test.ts) | 预警曲线、位置与提示、时间选区边界、镜像、Flick 曲面与原轮廓的面积一致性、斜轨条带、接缝、顶点颜色、缓冲区扩容与复用 |
| [浏览器流程](../e2e/playtest.spec.ts) | 物理键、鼠标、真实 Pointer Lock 的获取与释放、锁定被拒后的回退、同押和采样诊断、辅助、重试、失焦、循环、画面和声音设置、镜像、全屏、回放、从具体分段返回后编辑撤销、保存重开、项目及难度切换、资源加载与弹窗竞争 |

### 时间独立性

同一输入逐条比较目标、归属、判定、证据时间、定案时间、分数、连击、安全状态和统计。覆盖 30、60、90、120、144、165、240 FPS、固定种子的随机间隔和 50、100、200、2000 ms 卡顿。另有迟到输入重排、两种鼠标模式下 150 点跨批次随机插入、检查点内外回退、主动向后定位和一次性重放对照。精确微秒断言放在纯内核。浏览器测试同时使用可控音频时钟和解码静音后的真实 Web Audio 时钟，键鼠从 DOM 入口进入。浏览器合成输入无法测量人体、键盘矩阵、USB 轮询或扬声器延迟。

### 视觉验收

[截图用例](../e2e/playtest-visual.spec.ts)覆盖准备、五页设置、输入检查的同押及间隔报告、预滚、六键同押、连续漏掉 24 个头部后的可读性、激活和断开的 Hold、Flick、SkyArea 跟随、红色惩罚与恢复、暂停、练习间歇、全谱手动与自动总览、逐点轨迹和时间分析。WebGL 回归显式使用 SwiftShader 以复现像素结果，另测 Canvas。32 张新增图和 8 张涉及工具栏的历史图先在仓库外生成并目视检查，仅接纳审核过的对应图。原有断言与差异门槛保留。换设备出现差异时，请另设临时 Playwright 配置的 `snapshotPathTemplate` 和 `outputDir` 指向仓库外，只生成受影响用例并检查原图、候选及差异。

[布局与输入投影](../e2e/playtest-layout.spec.ts)在 100% 下逐一检查 960×640、1024×768、1280×720、1366×768、1440×900、1920×1080、2560×1440 与 2560×1080。另取 960×640 和 1440×900 分别模拟 125%、150% 与 200%。两种后端都在准备、设置、输入检查、按住、暂停、总览与记录状态下改变尺寸。检查标题、操作栏和画幅边界，重新按画面投影移动鼠标，验证不会按物理缓冲区误算横坐标。

### 性能数据

详见[专项压力与生产基准](playtest-performance.md)。开发探针区分输入、判定、可见场景、Pixi 提交和 HUD。生产基准在没有探针的构建上记录浏览器回调间隔。合成事件到图层更新的时间未包含屏幕扫描和物理输入延迟。SwiftShader 的渲染调用返回也不能代表软件光栅化已显示一帧。

## Windows 实机检查

单独构建了带隔离标识的 Tauri 测试实例。它使用独立的应用数据和 WebView2 目录，关闭默认音量，测试只连接该实例。Windows WebView2 159.0.4402.78，Intel Graphics D3D11，系统逻辑缩放 150%。输入检查页成功接收六轨同押及 41 个合成鼠标事件，停止后可以在同一会话继续准备。验证 1440×900 窗口、1707×1067 全屏与恢复，WebGL、输出时间戳、预滚、暂停、重试、双向 Flick、双侧轨和跨轨换指、结算及恢复编辑器。一次合成手动输入得到 19 个判定，17 Shiny、2 Perfect、0 BREAK。使用真实输出时钟，这组结果随事件调度会变化。最终交付的 EXE 单独按正常应用标识构建，不携带测试实例的调试参数或临时路径。

### 仍需人在设备上确认

1. 在「键盘与鼠标」确认键位，再进「输入检查」用左 Shift、A、S、D、F、空格试六键同押、两侧与三键组合。换主键或备用键验证硬件冲突。检查中文输入法、Alt+Tab、系统弹窗和鼠标锁定丢失后的恢复准备。
2. 同一高回报率鼠标在两种输入模式下连续横移、反向扫动、靠边返回和跟随窄区。可先在「输入检查」采集 30 秒，再在实际谱面中各持续至少 30 秒，记录设备与驱动、标称回报率、DPI、视口缩放和「轮次与设备」的 P50、P95、P99、最大、活动最大、同戳数及活动间隔超过 8 ms 的比例。将可疑空档与判定轨迹对照。只有重复观测到较大缺口影响实际判定才考虑原生适配。
3. 分别接有线与蓝牙输出做听音校准，比较按键声和命中显示，核对切换默认设备后是否暂停，以及绝对音频偏移 99 与 100 ms 的静音分界。需要硬件仪器才能测量输入到光子或声压的真实延迟。
4. 真机在两块不同缩放显示器间移动，检查相对灵敏度、绝对横坐标、全屏、休眠唤醒与恢复。再用系统文件对话框打开自己的旧工程，核对曲绘、音乐与保存重开。未制作或试装安装包。
