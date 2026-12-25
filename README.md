# In Falsus Chart Studio

一个非官方、本地优先的 Windows 社区制谱器。项目使用原创界面与合成测试数据。

## Milestone 2 · 键鼠试玩

打开或导入自己的谱面，按 **F9**，选择「从头」后再按 F9。六轨从左到右是 **左 Shift、A、S、D、F、空格**。鼠标左右移动跟随 SKY，按箭头方向划过 Flick，无需点击。按 Esc 暂停或继续，F9 重试，F8 在本轮后停止循环，F11 切换全屏。未保存的修改也能直接试玩。

要练一小段，按 **F9** 后直接在预览下方点选起点，拖动 **A / B** 选段，再勾选「循环练习」。可以放大选段、跳到相邻音符，也可以用「编辑光标」或「选区」沿用编辑器里的位置。[查看操作图解](docs/playtest-user-guide.md#练难段)。

想先试键鼠手感，可以从「导入原生谱面」打开 [9.525 秒无音乐练习谱](tests/fixtures/edge-drills.spc)。它包含 S / D 宽长条换手、带内短划、12 ms 急转和密集同向、反向 Flick。详见[分段打法与逐键复盘](docs/playtest-user-guide.md#用一张短谱试换手短划和急转)。

![试玩中的地面同押](e2e/playtest-visual.spec.ts-snapshots/webgl-chord-chromium-win32.png)

- 支持全手动、地面手动、SKY 手动和自动演示。辅助部分有单独标识。预滚、键位、镜像、音频偏移、输入补偿和显示设置只保存在设备上。
- 「试玩设置 → 输入检查」能检测键盘同押、鼠标采样间隔和超过 8 ms 的活动间隔比例。在「偏移与校准」里可以跟拍校准并试听音频偏移。
- 只有从头单次试玩自动进入全谱总览。从中间开始、选段或循环时，结束后可直接再练。可查看逐点判定、误差分布与鼠标轨迹，定位到原音符或分段，或重复练习附近几秒。
- 正式版资料优先，未说明的细节单独记录 Demo 证据与本项目选择。试玩成绩用于本地调谱，不与官方服务交换数据。

[操作与校准](docs/playtest-user-guide.md) · [判定证据](docs/playtest-mechanics.md) · [画面与反馈](docs/playtest-feedback.md) · [时钟与设备](docs/playtest-devices.md) · [架构](docs/playtest-architecture.md) · [测试](docs/playtest-testing.md) · [性能](docs/playtest-performance.md)

## Editor UI 2.0

打开工程后，左上角的工程名可展开文件菜单。中央控制播放、长按预览、定位与倍率。第二行切换难度、时间吸附、SKY 水平对齐、谱面流速和网格。播放倍率改变试听速度，谱面流速改变画面中的可视距离。

检查器可以切换「属性」和「定时」。时间轴位于画布下方，点击「定时工具」可直接进入 Tap Tempo、BPM、首拍与瞬态导航。拖动分隔线调整面板，双击复位。右上角「编辑器设置」可恢复整个布局。布局只记录在本机。按 F10 进入或退出仍可制谱的沉浸编辑模式。

详见 [设计与入口对照](docs/editor-ui-2.md)、[交互规范](docs/editor-ux.md) 和 [测试基线](docs/testing.md)。

## 当前里程碑

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 编辑器；
- 按游玩几何报告重建的固定 16:9 透视画幅，统一相机投影和命中测试；独立地面、侧轨、外墙及框线，保留原创材质和常驻 SKY 编辑底板；
- 桌面端在选定的父目录下创建全新的工程文件夹。文件夹名默认随工程名生成，也可单独指定。原生谱面、创作者音频、曲绘和 `project.ifproj.json` 都存放在该目录。
- 欢迎页可导入明文 `.spc/.txt`，选择难度与定数后创建独立新工程；
- 从欢迎页或工程菜单选择 `project.ifproj.json` 打开桌面工程，顶部可导入音频和 PNG/JPEG/WebP 曲绘。
- Tap、Hold、Flick、分段 SkyArea、BPM、Track、原生 lane 轨道显示预览、框选/Ctrl 多选、完整谱面时间范围选择、批量移动、复制/剪切/粘贴、镜像、地面按键宽度拖拽、SkyArea 合并与分段拆分、相同轨道范围的地面重叠保护、撤销/重做、自动保存和浏览器便携工程；
- 面向人工定时的 Tap Tempo、固定阈值瞬态导航、首拍/BPM 快捷微调、可调音量节拍器、波形显示增益、循环试听、长按预览（松开回到起点）和 BPM/流速事件聚焦；
- 原生 `beats` 与 SKY 坐标以精确 Rational 保存；Flick/SkyArea 坐标可用紧凑分数编辑，原生导出的共同分母与紧凑显示一样不超过 128，Hold 与 SkyArea 活动分段可拖动尾部菱形调整时长，SkyArea 每个端点（含连接点两侧）都可直接拖动宽度和中心、互不联动；单击分段只水平平移该段，双击选中整个 SkyArea 后整体平移；SkyArea 使用左右边界独立缓动；
- SKY 水平对齐开启时，拖动与左右方向键和时间吸附一样只落在离散网格点上，不足半格保持原位置；
- 对未知或无法表达的原生行保留原文并显示警告。

## 开发

需要 Node.js 22+ 和 pnpm。桌面构建还需要稳定版 Rust、WebView2 与 Microsoft C++ build tools。

```powershell
pnpm install
pnpm test
pnpm build
pnpm dev
```

用 `pnpm tauri build --no-bundle` 可以单独生成 `src-tauri/target/release/infalsus-editor.exe`。Windows 需要 WebView2 Runtime。工程不依赖本机安装游戏。

桌面开发与打包：

```powershell
pnpm tauri dev
pnpm tauri build
```

Windows 正式发布只生成当前用户范围的 x64 NSIS 安装包，不生成 MSI。版本以 `src-tauri/Cargo.toml` 为源，发布检查、NSIS 构建与 SHA-256 生成可一次执行：

```powershell
pnpm release:windows
```

安装目录保持为 Tauri 主程序与卸载器；前端、SVG、Inter 字体和编辑器音效均嵌入应用版本。用户偏好位于 `%APPDATA%\studio.infalsus.chart`，恢复快照与 Info 级诊断日志位于 `%LOCALAPPDATA%\studio.infalsus.chart`。覆盖安装和默认卸载不会删除这些数据，也不会触碰用户自行选择的工程目录。安装包不捆绑 WebView2，目标 Windows 系统需已有 WebView2 Runtime。

## 项目格式

工程目录结构：

```text
project-folder/
├── project.ifproj.json
├── minimal.spc
├── ultimate.spc
├── creator-audio.ogg
└── creator-jacket.webp
```

`project.ifproj.json` 是 v2 manifest。原生 `.spc` 没有曲名、难度、定数或资源引用，这些信息由 manifest 或导入对话框提供。桌面端选择父目录后创建全新的工程子目录；资源导入会把音频或曲绘原子复制到该目录并完整保存工程。浏览器便携工程是包含 manifest 与原生谱面文本的 `infalsus-portable-v2` JSON envelope，不嵌入二进制资源。旧 JSON 谱面格式不迁移。

原生文本的主要命令为 `chart(bpm,beats)`、`bpm(timeMs,bpm,beats)`、`track(timeMs,multiplier)`、`lane(timeMs,laneIndex,enabled)`、`tap(timeMs,width,key)`、`hold(timeMs,key,width,lengthMs)`、`flick(...)` 和 `skyarea(...)`。原生时间和时长使用整数毫秒读写，内部仍持久化为整数微秒；`chart`/`bpm` 的 BPM 导出至少带两位小数，`beats` 在解析时保留精确 Rational，导出始终恰好两位小数并按常规四舍五入（例如 `4.125` 导出为 `4.13`），输入仍支持 `0.5` 等非整数十进制。`track` 的流速倍率始终以浮点形式导出，整数倍率写作 `1.0`、`2.0`。`flick`/`skyarea` 的位置与宽度共用一个分母，导出时该分母不超过 128：存储分母的最小公倍数超过 128 时，改写为左右边界偏移最小的最近值并给出汇总警告。

规范细节见 [`docs/chart-format.md`](docs/chart-format.md) 与 [`docs/spc-compatibility.md`](docs/spc-compatibility.md)。

几何参数、报告中的旋转表述冲突及独立像素验算见 [`docs/playfield-geometry.md`](docs/playfield-geometry.md)。

## 声明

这是独立的社区工具，与 lowiro 或 In Falsus 开发者无隶属、授权或背书关系。用户应自行确认导入音乐与图片的使用权。
