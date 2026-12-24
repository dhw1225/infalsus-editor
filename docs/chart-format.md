# 项目与谱面格式 v2

应用偏好、恢复数据和日志不属于工程格式。`settings.v1.json` 与 `autosave-v2.json` 位于平台应用数据目录，不会给 v2 manifest、原生 SPC 或便携 envelope 增加字段。

## 目录布局

```text
project-folder/
├── project.ifproj.json
├── minimal.spc
├── ultimate.spc
├── creator-audio.ogg
└── creator-jacket.webp
```

路径相对于工程目录，必须是 Windows 可直接创建的单个子文件名，不能包含路径分隔符、控制字符、Windows 禁用字符、尾随空格/点或 `CON`/`LPT1` 等保留名。谱面、资源与 `project.ifproj.json` 的目标名按大小写不敏感规则必须全局唯一；chart/chart、asset/asset、asset/chart 及保留 manifest 名冲突都会拒绝。已有目标在读写前还必须 canonicalize 到工程目录内部，指向外部的符号链接不会被跟随。桌面端新建时选择父目录并创建全新的工程子目录；打开时选择其中固定命名的 `project.ifproj.json`。

Manifest 与单个原生谱面文本各限制为 16 MiB；浏览器便携 envelope 限制为 64 MiB；创作者音频/曲绘沿用 1 GiB 上限。

当前只读取 schema v2；没有旧 JSON 谱面迁移路径。自动保存使用独立的 v2 key。

## Manifest

`project.ifproj.json` 保存工程元数据和每个难度的引用：

```json
{
  "schemaVersion": 2,
  "projectId": "...",
  "metadata": {
    "title": "曲名",
    "artist": "",
    "charter": "",
    "illustrator": "",
    "createdAt": "2026-08-07T00:00:00.000Z",
    "updatedAt": "2026-08-07T00:00:00.000Z"
  },
  "assets": {},
  "charts": [{
    "difficulty": "ultimate",
    "chartFile": "ultimate.spc",
    "level": "10+",
    "editorExtensions": {
      "offsetUs": 0,
      "laneVisibilitySource": "spc",
      "laneVisibility": []
    }
  }]
}
```

`level` 是自由文本，可以为空。`project.ifproj.json` 只保存工程元数据、谱面文件引用和编辑器扩展，不保存谱面几何快照。`editorExtensions.offsetUs` 保存原生文本无法表示的偏移。桌面端重新打开工程时会按 manifest 重新读取每个引用的 `.spc`。

桌面和便携工程保存时均为每个难度写入 `editorExtensions.laneVisibilitySource = "spc"`，并保留 `laneVisibility` 镜像供旧版本读取。带标记的谱面只使用原生 `lane(...)` 事件，外部修改、移动或删除全部事件都会生效。无标记的旧工程只要有一条可解析的原生 `lane`，也以原生事件为准。若没有可解析的原生 `lane` 且镜像非空，无法区分旧版仅存镜像和外部删除全部事件的情况，编辑器会读取镜像并提示核对。保存一次后即按标记处理。

## 原生谱面文本

每个 `.spc` 是 UTF-8 明文。原生文件不包含曲名、难度、定数、音频或图片引用。

```text
chart(170.00,4.00)
bpm(1000,200.00,0.50)
track(1200,1.25)
lane(1300,2,0)
tap(1500,1,3)
hold(2000,2,1,600)
flick(3000,16,32,8,4)
skyarea(4000,16,32,8,20,32,8,1,2,600,0)
```

参数约定：

- `chart(bpm,beats)` 保存基础 BPM 和每小节的原生 `beats`；`bpm(timeMs,bpm,beats)` 保存同样的节拍字段。导出 BPM 至少带两位小数（`170 → 170.00`、`170.5 → 170.50`），百分位之后的合法 BPM 精度如 `170.125` 原样保留。十进制 `beats` 会在 TypeScript 中按十进制 token 转成精确 Rational，例如 `0.5 = 1/2`；导出时始终恰好保留两位小数并按常规四舍五入（`4 → 4.00`、`0.5 → 0.50`、`4.125 → 4.13`），无法精确表示为百分之一时会警告并输出舍入后的值。
- 原生时间和时长必须是整数毫秒。内部和 manifest 扩展使用安全整数微秒；导出时内部亚毫秒值四舍五入到整数毫秒并产生警告。
- `track(timeMs,multiplier)` 的倍率始终写成浮点 token：整数倍率导出为 `1.0`、`2.0`，非整数保留百万分之一固定点中的全部有效小数（如 `1.25`、`1.250001`）。解析仍接受 `1` 这样的整数写法。
- `lane(timeMs,laneIndex,enabled)` 的轨道索引为 `0–5`，`enabled` 为 `0` 或 `1`；状态从事件时间起持续到该轨道的下一条 lane 事件。
- `tap(timeMs,width,key)` 的第二个参数是宽度，第三个是起始轨道/按键；`hold(timeMs,key,width,lengthMs)` 的顺序不同，长度仍是毫秒。
- `flick` 的位置和宽度使用共同分母；方向码 `16` 映射为左，`4` 映射为右，其他码保留并警告。导出时以编辑器内部 `direction` 为准：当旧原生方向码与当前语义不一致时输出规范码 `16/4`，不会让导入时保留的 `nativeCode` 覆盖用户修改；未知码在语义未改变时继续保留。编辑器的水平对齐会让新建或水平拖动得到的 center/width 使用会话选择的固定分母 `16/32/64/128`（默认 `64`），导出仍由现有共同分母逻辑写出，不增加新的原生参数。
- `flick` 与 `skyarea` 每个端点的位置和宽度共用一个原生分母，该分母不超过紧凑显示上限 `128`。center/width 存储分母的最小公倍数不超过 128 时原样写出（水平对齐保留的未约分分母，如 `32/64`，照旧输出）；否则在分母 `1..128` 中逐一取四舍五入的位置/宽度分子，选择左右边界最大偏移（`|Δcenter| + |Δwidth|/2`）最小者，同误差取较小分母。能在 128 内精确表示的值（如 `1/2` 与 `1/3` 写作 `3,6,2`）不产生警告；确需近似时，每个难度汇总一条警告，给出近似端点数和最大边界偏移。近似不会引入源数据没有的宽度或左右越界问题；相同端点得到相同原生三元组，SkyArea 接缝保持一致。内部 Rational 不因导出而改写，重新打开原生文件后才读到近似值。
- `skyarea` 必须包含第 11 个 `group_id` 参数；`shape_l` 和 `shape_r` 分别是左、右边界缓动，而不是中心和宽度缓动。`0/1/2` 分别为 linear/ease-out/ease-in。
- 编辑器新建且没有原生 group ID 的 SkyArea 分组，导出时会按稳定遍历顺序分配确定性的非负 group ID。

已知、格式错误或无法表达的行不会静默丢失：原文放入 `chart.native.unknownLines`，重新导出时追加到文件末尾并报告警告。未知行并不保证游戏接受导出的文件。

## 数值与模型

- 所有时间、持续时间、固定点 BPM、Track 倍率和 Rational 分子/分母均为安全整数；Hold 结束时间、SkyArea 分段末端以及任何时间平移后的结果也必须仍是安全整数，整次命令否则原子拒绝；
- `bpmMicro = BPM × 1,000,000`，`multiplierMicro = multiplier × 1,000,000`；
- SKY 坐标仍以 `[0,1]` 中的 Rational 中心/宽度保存。Inspector 接受精确分数、整数和有限小数；显示使用分母不超过 128 的紧凑近似但不改写内部精确值，原生导出使用同一上限（见上文 `flick`/`skyarea`）。校验通过 BigInt 中间值精确比较 Rational，`0` 和 `1` 是合法的闭区间边界，不使用浮点 epsilon。水平对齐是编辑会话中的交互设置，不写入 bundle、autosave 或偏好：开启时，新建和整体移动会将 center 与 width 分别按选定分母 `D` 进行整数网格量化，并以未约分的 `D` 保存，左右边界由这两个值推导；整体拖动和左右方向键只按整格移动，不足半格时保留源坐标，不再存在跟随指针的连续区间；偏离网格的中心第一步落到移动方向上相邻的网格线，宽度取最近网格值。Flick 手柄和 SkyArea 每个端点的宽度手柄都从手势快照固定中心、对称量化宽度，并保持两侧边界在闭区间内；SkyArea 端点中心手柄沿用整体移动的整格规则，只平移该端点中心并保持宽度，相邻分段的首尾因此可以各自取值。关闭时保留中心固定的精细宽度编辑行为。SkyArea 采样先求左、右边界，再分别使用两侧缓动，最后遵循同一边界重建规则还原中心/宽度；`.spc` 的语法、解析和持久化结构不因该设置改变。
- offset 只属于编辑器扩展；轨道可见性事件通过原生 `lane(...)` 保存，manifest 中的 `laneVisibility` 仅用于旧工程兼容。

## 浏览器便携工程

浏览器下载一个 JSON envelope；资源字段会保留文件名，但音频和曲绘二进制不会嵌入：

```json
{
  "schemaVersion": 2,
  "format": "infalsus-portable-v2",
  "manifest": { "...": "同上" },
  "charts": { "ultimate": "chart(170.00,4.00)\n...\n" }
}
```

重新导入时，envelope 先完整验证，再把每个原生文本交给 TypeScript 解析；`charts` 中的原生文本是便携工程的谱面内容来源。`charts` 文本集合必须与 manifest 引用的难度集合完全一致；缺失或额外难度都会拒绝。当前工程有未保存修改时，只有解析成功后才询问是否替换。Rust/Tauri 只负责安全地读写 manifest 和文本，不解释谱面语义。原生文件导入桌面工程后会复制为工程目录内的 `.spc`，不会建立对外部原始路径的实时链接。
