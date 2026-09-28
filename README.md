# In Falsus Chart Studio

一个非官方、本地优先的 Windows 社区制谱器。项目使用原创界面与合成测试数据。

## 当前里程碑

- Tauri 2 / React 19 / TypeScript / Vite / PixiJS 8 编辑器；
- 按游玩几何报告重建的固定 16:9 透视画幅，统一相机投影和命中测试；独立地面、侧轨、外墙及框线，保留原创材质和常驻 SKY 编辑底板；
- 新建时先命名工程并选择父目录，桌面端创建全新的同名工程文件夹；原生谱面、创作者音频、曲绘和 `project.ifproj.json` 都存放在该目录；
- 欢迎页可导入明文 `.spc/.txt`，选择难度与定数后创建独立新工程；
- 欢迎页通过选择 `project.ifproj.json` 打开桌面工程，顶部可导入音频和 PNG/JPEG/WebP 曲绘；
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
