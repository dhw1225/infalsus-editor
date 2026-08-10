# 测试基线

验证分为三层：

- Vitest 覆盖 v2 schema、native 文本解析/导出、chart/bpm/track/lane/tap/hold/flick/skyarea 命令、tap width/key 映射、整数毫秒边界、缺失 group ID 与非法 lane 警告、`beats=0.5/3/4/7`、播放倍率十进制舍入、标准分音名称、Field 专属增益、轨道显示区间与事件锚点、左右 Field 边界缓动、分组 Field、地面半开区间冲突、框选几何、批量移动与复制/剪切/粘贴、镜像、完整 chart 的时间范围选择、时间轴滚动后的选区稳定性、批量手势成员快照、Inspector no-op history、Field/控制事件整体时间偏移、GROUND/SKY 边界复用、同类公共属性批量修改和冲突原子拒绝、未知/非法行警告、音频/曲绘资源引用、Windows 工程文件夹名、便携工程往返和 manifest 扩展往返；同时覆盖时间、视觉、采样、命中音效、撤销/重做等核心逻辑。
- Playwright 使用仓库内合成 `.spc`、音频和原创最小图片测试欢迎页导入、工程命名、难度/定数选择、曲绘导入、自定义播放倍率、滚轮方向、轨道显示预览与事件对齐、Tap/Hold/Flick/Field/BPM/Track 显示、框选与 Ctrl 多选、范围选择点击/手动输入及自动返回 Select、滚动时间轴后的选区稳定性、Inspector 草稿提交/取消和批量 Apply、播放时选择暂停、含控制事件的剪贴板流程、GROUND/SKY 选中层高亮、选中场景截图、分音网格开关、Field 分段连接，以及便携工程保存与重新导入。
- Cargo 测试验证全新工程目录创建、按 manifest 加载、`.spc` 明文原子保存、音频/曲绘资源冲突与覆盖、路径遍历防护和工程目录约束。

用户提供的真实 `chart.txt` 只用于研究，不复制进仓库。

## 命令

```powershell
pnpm test
pnpm build
pnpm test:e2e
cargo test --manifest-path src-tauri/Cargo.toml
```

当前环境已验证的具体数量以最近一次命令输出为准；Inspector 批量编辑需要同时保持“无变化无历史”和“冲突整批拒绝”两条回归断言。GPU 性能基准仍是后续工作。
