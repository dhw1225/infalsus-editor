# 测试基线

验证分为三层：

- Vitest 覆盖 v2 schema、native 文本解析/导出、chart/bpm/track/lane/tap/hold/flick/skyarea 命令、BPM 至少两位小数且 micro-BPM 无损往返、Rational 分数/小数精确解析与 128 分母紧凑显示、tap width/key 映射、整数毫秒边界、缺失 group ID 与非法 lane 警告、`beats=0.5/3/4/7`、播放倍率十进制舍入、标准分音名称、SkyArea 专属增益、轨道显示区间与事件锚点、左右 SkyArea 边界缓动、分组 SkyArea、SkyArea 尾部快照预览/后缀平移/最小时长/撤销取消、地面半开区间冲突、框选几何、批量移动与复制/剪切/粘贴、镜像、完整 chart 的时间范围选择、时间轴滚动后的选区稳定性、批量手势成员快照、Inspector no-op history、SkyArea/控制事件整体时间偏移、GROUND/SKY 边界复用、同类公共属性批量修改和冲突原子拒绝、天地网格独立会话态、未知/非法行警告、音频/曲绘资源引用、Windows 工程文件夹名、便携工程往返和 manifest 扩展往返；同时覆盖波形金字塔、固定阈值瞬态/抑制/导航边界、Tap Tempo 滚动中位数、当前节奏段解析、BPM/Beat 0 微调与插入历史、事件聚焦会话隔离、分辨率选择、时间/像素换算、自适应刻度、视窗缩放/边界、SkyArea 起点排序、直线/独立缓动曲线采样、错位分段和重合分组保真、同时间对象循环导航、循环时钟、逐轮按键音和逐轮节拍器、首拍对齐历史及会话态隔离。
- 性能回归额外验证逐帧播放位置不会通知低频 editor store，并对 1k、10k、30k 合成对象运行循环按键音压力测试。测试通过属性访问计数约束每 25 ms 窗口只能访问二分命中的局部事件与活动持久区间，避免用易受机器波动影响的严格墙钟阈值判断算法复杂度。
- Playwright 使用仓库内合成 `.spc`、带已知脉冲的 WAV 和原创最小图片测试欢迎页导入、工程命名、难度/定数选择、曲绘导入、自定义播放倍率、滚轮方向、轨道显示预览与事件对齐、Tap/Hold/Flick/SkyArea/BPM/Track 显示、Flick/SkyArea 分数显示与分数/小数/非法输入、多选 Flick 公共宽度、SkyArea 尾部前后拖动及 Inspector 时长同步、框选与 Ctrl 多选、范围选择点击/手动输入及自动返回 Select、滚动时间轴后的选区稳定性、Inspector 草稿提交/取消和批量 Apply、播放时选择暂停、含控制事件的剪贴板流程、GROUND/SKY 选中层高亮、脉冲瞬态标记与边界导航、波形增益、Tap Tempo 应用、Beat 0/BPM 微调、BPM 变化插入与事件聚焦、节拍器音量、循环试听、定时条折叠和透视画布尺寸同步、同拍同位置 Tap/Flick 透明叠层及左黄向上/右绿向下 Flick 渐宽扫线截图与像素检查、重合直线/曲线 SkyArea 与地面 Hold/Tap 共存截图、选中场景截图、天地分音网格独立开关及高亮优先级、SkyArea 分段连接，以及便携工程保存与重新导入。
- `pnpm test:perf` 在 Vite 开发构建中启用 React Profiler 和 Canvas 计时探针。普通播放必须只提交 Perspective、DOM 播放头和时间读数，Inspector、工具栏静态区、工程操作区及时间轴 Canvas 保持零提交；连续跟随要求 Canvas 重画 P95 小于 8 ms、每秒累计占用小于 250 ms。探针默认关闭，不进入生产运行路径。
- Cargo 测试验证全新工程目录创建、按 manifest 加载、`.spc` 明文原子保存、音频/曲绘资源冲突与覆盖、路径遍历防护和工程目录约束。

当前 TypeScript 回归还覆盖重构后的职责边界：四个 Zustand slice 共用唯一历史入口且会话 slice 不改变 bundle/dirty/history；播放时钟、音乐源、按键音调度和解码/波形回退可独立测试；时间轴命中几何与 Canvas 渲染解耦；Perspective 框选注册表支持同一对象的多个屏幕多边形，动态对象渲染器不直接依赖 Zustand。完整 Playwright 继续作为 Pixi 图层顺序、pointer capture、自动跟随、Tooltip、Escape 取消和“一次手势一条历史”的跨模块验收。

用户提供的真实 `chart.txt` 只用于研究，不复制进仓库。

## 命令

```powershell
pnpm test
pnpm build
pnpm test:e2e
pnpm test:perf
cargo test --manifest-path src-tauri/Cargo.toml
```

当前环境最近一次验证为 20 个 Vitest 文件、152 项 TypeScript 测试、单 worker 下 22 项 Playwright Chromium 流程和 7 项 Rust 测试；Inspector 批量编辑与人工定时命令均保持“无变化无历史”，会话偏好不改变 bundle/dirty/history。GPU 性能基准仍是后续工作。
