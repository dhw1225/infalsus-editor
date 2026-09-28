# 测试基线

Tap/Hold/Flick 的独立轮廓、参考尺寸与合成视觉用例见 [音符外观重建](note-appearance.md)。`e2e/note-materials.spec.ts` 单独覆盖宽窄音符、Canvas/WebGL、DPR 2 裁剪与沉浸布局，以及短 Flick 显示尾部超出逻辑宽度后的选择/拖宽/撤销重做。

验证分为三层：

- Vitest 覆盖 v2 schema、native 文本解析/导出、chart/bpm/track/lane/tap/hold/flick/skyarea 命令、BPM 至少两位小数且 micro-BPM 无损往返、track 倍率始终以浮点 token 导出（整数写作 `1.0`）且固定点无损往返、Flick/SkyArea 原生共同分母不超过 128（存储分母可容纳时原样输出、可精确约分时不警告、边界接触不越界、相同端点与 SkyArea 接缝一致、汇总警告、重新解析后再导出文本不变，以及 400 个随机百万分辨率端点全部合法且最大边界偏移不超过 1/128）、水平对齐的整格移动（不足半格保持源坐标、偏离网格的中心按移动方向落到相邻网格线、夹紧不会反向）与 Store 拖动预览只落离散位置、SkyArea 端点枚举（每段起点与终点、容差内连接点标记两侧、超出容差的间隙不标记）、连接点两侧宽度与中心各自独立编辑（对齐整格、半格保持、边界夹紧、未对齐精细移动与取消）、分段选择只水平平移当前段且时间锁定、双击整体选择后整段链时间与水平一起平移、单段 SkyArea 仍可移动时间及其他选择方式回到整体、连接点上下半行热区与中心手柄夹在两侧宽度手柄之间、拥挤端点行只占相邻行距离的三分之一、Hold 尾部拖动（半开区间重叠保护、1 µs 下限、撤销重做与取消）、Rational 分数/小数精确解析、BigInt 精确比较与 128 分母紧凑显示、SKY 闭区间边界重建、Flick/SkyArea 中心固定的对称宽度调整（16/32/64/128 分母、快照重建、最小宽度和边界）、SkyArea 相邻合并的低/高 BPM 微秒连接容差（≤2 ms/≤1 ms）、水平接触判定及 Store 合并/撤销/拒绝路径、单选 Inspector 与多选批量共用的地面轨道合法性规则（与校验器的 lane 错误逐项一致，违规组合不入历史，导入的违规范围仍可修改其他属性）、渲染桥接与校验提示、重复尾段预览不累计毫秒四舍五入、旧漂移数据拖宽规范化、四类 SkyArea 端点手柄共用路径、非有限小数宽度的整组选区移动与边缘放置、整数毫秒/安全整数/尾部加法边界、未知行保留、Windows 直接子文件与大小写冲突、便携 chart 集合完全匹配、16/64 MiB 浏览器限制、FIFO 写入及失败恢复、autosave 存储异常、独立音频 load/play generation、规范化 seek、播放中定位到解码尾部的同步结束、连续 seek/倍率/循环更新的 latest-request-wins 重启、播放/手势历史保护，以及原有波形、瞬态、Tap Tempo、时间轴、Perspective、循环时钟、按键音/节拍器和 1k/10k/30k 压力覆盖。视觉新增覆盖报告相机投影与随深度变化的侧轨坡度、完整 CSS→Pixi palette、场景主题隔离、确定性纹样/uniform、可见时间边界、池上限与销毁、Canvas fallback、辉光分辨率和当前时间草稿同步。
- 性能回归额外验证逐帧播放位置不会通知低频 editor store，并对 1k、10k、30k 合成对象运行循环按键音压力测试。测试通过属性访问计数约束每 25 ms 窗口只能访问二分命中的局部事件与活动持久区间，避免用易受机器波动影响的严格墙钟阈值判断算法复杂度。
- Playwright 使用仓库内合成 `.spc`、带已知脉冲的 WAV 和原创最小图片覆盖既有完整编辑流程，并额外验证低 BPM 下带 1 ms 间隙及高 BPM 下 1 ms/2 ms 边界的 SkyArea Ctrl 多选与 Inspector 手动合并保留原始分段、同名音频替换不会停在解码状态、播放中导入曲绘会先暂停并保存新引用、透视区滚轮与判定线拖动同步运输游标且吸附开启时会在 Beat 0 偏移后回到方向最近网格线、`Shift+wheel` 按整拍移动、−5 s 边界不越界，后续选择/框选/循环/倍率/人工定时/曲绘导入不回跳、贴住 SKY 左右边界的长 Flick 与 SkyArea 在连续拖宽、提交、撤销和重做期间始终无越界校验、选中 Hold 拖动尾部菱形调整时长（16 分音吸附、撤销重做与 Escape 取消，切换到其他放置工具时隐藏菱形）、三段 SkyArea 的 6 个端点各有宽度对与中心手柄（连接点下半行编辑前段终点、上半行编辑后段起点，互不联动，链尾中心移动后撤销恢复）、单击分段拖动只水平平移该段并在拖动时提示时间锁定、左方向键按整格移动当前段、双击选中整体后拖动整体平移时间与水平、再次单击回到分段选择、播放中定位到音频尾部会同步恢复暂停按钮、文本输入 Ctrl+Z 不触发全局历史、当前时间 Enter/blur 提交与 Escape 取消、单选 Inspector 拒绝越出地面轨道规则的起始轨道/跨度组合、长按预览在 250 ms 后才开始且松开指针或按键、窗口失焦后都回到按下时的位置并与普通播放互斥、播放中 Delete/Undo 不修改选区或谱面、脏工程便携导入的取消/确认，以及解析失败不破坏已载入音频和播放能力。
- 水平对齐回归覆盖 16/32/64/128 分母规范化、默认开启的会话设置、独立 SKY 水平辅助线的显示/隐藏与密度、Flick/SkyArea 放置、整体拖动（浏览器中以 16 分母验证拖动途中只出现离散网格值、半格内保持原中心而时间照常吸附、左右方向键每次一格）、Flick 及 SkyArea 各端点的中心固定对称宽度手柄、端点从手势快照稳定重建、边界与最小宽度约束、关闭后的精细编辑、Inspector 精确输入例外、固定共同分母导出、导入超过 128 分母的原生 SKY 行后便携保存写出 `track(…,1.0)` 与不超过 128 的共同分母、状态栏汇总警告、重新打开后 Inspector 显示近似分数且再次保存文本不变，以及 1024/960 宽度下的 `水平对齐`/`水平分母` 控件和无横向溢出；SkyArea 连接回归覆盖 BPM 相关的 2 ms/1 ms 容差、透视图/时间轴渲染桥接、校验提示和原始微秒时间保留；新增流程统一先等待 `waitForSceneReady`。
- `pnpm test:perf` 在 Vite 开发构建中启用 React Profiler、Canvas 与 Pixi 计时探针。普通播放必须只提交 Perspective、DOM 播放头和时间读数，Inspector、工具栏静态区、工程操作区及时间轴 Canvas 保持零提交；连续跟随要求时间轴 Canvas 重画 P95 小于 8 ms、每秒累计占用小于 250 ms。10k 混合谱的 Pixi scene-update P95 必须小于 8 ms、超过 20 ms 的样本低于 1%、预热后 scene-update 与 GPU submit 均不得出现 50 ms 样本；1k/30k seek、resize、循环和工程切换还要求显示节点、Mesh、滤镜、纹理及 RenderTexture 数量有界且在切换后可回收。探针默认关闭，不进入生产运行路径。
- Cargo 测试验证全新工程目录创建、按 manifest 加载、`.spc` 明文原子保存、音频/曲绘资源冲突与覆盖、路径遍历防护、Windows 保留名/大小写冲突、manifest/payload 集合一致、canonical 越界和文本大小限制。
- AppData 测试覆盖版本化偏好 schema、浏览器/桌面 adapter、固定 IPC kind、写入失败后的 FIFO 恢复、一次性 localStorage 迁移、复读校验、损坏目标不覆盖、1/64 MiB 限制和并发原子写入；日志只允许固定事件描述，不包含谱面正文或资源内容。
- 视觉回归在真实 1440×900 viewport 运行；Canvas 路径保存欢迎页、工程对话框、空编辑器、完整编辑器、选中 SkyArea、About、错误态和紧凑布局基线，SwiftShader WebGL 另保存混合对象/选择/材质基线，工作区测试保存沉浸和 960×640 最小窗口状态。工具栏回归明确验证第一行资源导入、第二行网格/沉浸直接控制、键盘切换和 1024/960 无横向溢出。截图前必须等待 `data-scene-ready=true`，且其 layout version、`data-scene-width`、`data-scene-height` 与当前 Canvas 客户区完全一致；测试拒绝黑屏、旧尺寸帧和 resize 中间帧。稳定基线允许不超过 1000 个抗锯齿像素差，避免字体/SVG 栅格化抖动掩盖结构变化。

Playwright 还覆盖 F10/模式公告、编辑与沉浸切换时选择/历史/时间轴不变、focus 高度与 far-ground 重投影、960×640 抽屉 Tab 圈闭/Escape/焦点返回、1440↔960 resize、DPR=2 命中、时间轴与瞬态 seek 后时间输入同步，以及难度 tablist 的方向键/Home/End 行为。

当前 TypeScript 回归还覆盖重构后的职责边界：四个 Zustand slice 共用唯一历史入口且会话 slice 不改变 bundle/dirty/history；core ID 不访问 Web Crypto 且固定时间/随机源下仍保持进程内唯一；播放时钟、音乐源、按键音调度和解码/波形回退可独立测试；时间轴命中几何与 Canvas 渲染解耦；Perspective 框选注册表支持同一对象的多个屏幕多边形，动态对象渲染器不直接依赖 Zustand。`noUnusedLocals` 与 `noUnusedParameters` 进入正式 TypeScript 构建门禁。完整 Playwright 继续作为 Pixi 图层顺序、pointer capture、自动跟随、Tooltip、Escape 取消和“一次手势一条历史”的跨模块验收。

用户提供的真实 `chart.txt` 只用于研究，不复制进仓库。

## 命令

```powershell
pnpm test
pnpm build
pnpm exec playwright test --workers=1
pnpm test:perf
pnpm release:check
pnpm release:smoke
cargo test --manifest-path src-tauri/Cargo.toml
```

2026-09-28 最终验证：33 个 Vitest 文件、295 项 TypeScript 测试通过；完整单 worker Chromium 运行 58 项测试（其中 2 项为性能测试）全部通过，约 2.5 分钟，未更新任何截图基线；既有 SKY 移动/缩放用例曾在 Inspector 提交后立即读取中心输入框、偶发读到重绘前的旧值（旧代码重复运行同样会失败），现改为先等待提交后的值；新增的离散水平拖动用例已确认在旧的"半格内连续跟随"实现上失败。14 项 Rust 测试、生产前端构建、发布配置检查和 `git diff --check` 均通过。2026-09-06 的几何专项验收见下文及 `playfield-geometry.md`，2026-09-22 的音符外观专项见 `note-appearance.md`。

几何验收分别使用原生物理相机参数独立计算的固定数值样例，以及用户提供的游戏截图测量；Horizontal Gate Fit 的有效纵向 FOV 为 51.945°，不再沿用报告遗漏 Gate Fit 的 60° 投影样例，1920×1080 参考点误差小于 0.1 px；不再断言固定屏幕侧轨角度。检查固定 16:9 画幅、真实侧轨间隙、SKY 端点、近远裁剪及 UV 插值、24-unit 静态长度与 20.181811333-unit 运动长度的区分。浏览器回归覆盖留边不响应新手势、侧轨 Hold、关闭吸附的方向键移动及撤销重做、画幅切换后的命中，以及 Canvas/WebGL 一致的几何。

截图或坐标消费方在画幅切换后必须等待新的 layout version 与当前 Canvas 尺寸一致；减少动态效果模式真正禁用 CSS transition，避免极短的通用过渡制造中间布局。薄音符的装饰轮廓不能吞掉指针命中，左右宽度手柄热区分开并给中央拖动保留空间。渲染器销毁回归覆盖 StrictMode/回退初始化重叠时不能清空另一实例仍在使用的共享文字纹理池。

Inspector、合并、人工定时及既有文档命令继续保持无变化无历史，会话画幅和辅助显示不写入工程格式；原始整数微秒和 Rational 数据不因本次几何替换而重写。

独立截图基准只保存 SHA-256、内容范围、8 项测量及判读不确定度；最大归一化误差为 0.542%，低于 1% 门槛。`e2e/camera-reference.spec.ts` 导出 WebGL/Canvas 实际空谱面画幅与几何数据，`tools/render-playfield-comparison.mjs` 在仓库外生成保留原图比例的并排、SVG 叠加和误差表。参考图、游戏素材及对比报告中的原始像素不进入仓库。
