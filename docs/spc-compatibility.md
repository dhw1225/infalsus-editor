# 原生谱面文本兼容性

原生 `.spc/.txt` 文本是本项目 v2 工程的谱面源文件，解析器位于 `src/core/spc.ts`。它只处理 UTF-8 明文，不解包、不复制游戏安装目录中的哈希 `sam` 容器。

## 命令映射

| 原生命令                                       | 内部模型                                 | 状态                                                    |
| ---------------------------------------------- | ---------------------------------------- | ------------------------------------------------------- |
| `chart(bpm,beats)`                             | `baseTiming.bpmMicro` + Rational `beats` | 支持；`beats` 精确保留十进制语义                        |
| `tap(timeMs,width,key)`                        | `TapNote` 的 `laneSpan` + `laneStart`    | 支持；注意宽度在第二参数                                |
| `hold(timeMs,key,width,lengthMs)`              | `HoldNote`                               | 支持                                                    |
| `flick(timeMs,posB,widthA,widthB,direction)`   | `FlickNote`                              | 支持；16=左、4=右，其他方向码保留并警告                 |
| `skyarea(...,shape_l,shape_r,length,group_id)` | 一个 `FieldSegment`                      | 支持；shape_l/shape_r 是左/右边界缓动                   |
| `bpm(timeMs,bpm,beats)`                        | `TempoEvent`                             | 支持；三参数格式                                        |
| `track(timeMs,multiplier)`                     | `ScrollSpeedEvent`                       | 支持正倍率                                              |
| `lane(...)`                                    | 无原生输出                               | 不支持；转为 manifest `editorExtensions.laneVisibility` |
| 其他命令、无法解析或无法表达的行               | `chart.native.unknownLines`              | 原文保留并产生警告                                      |

原生文本没有难度、曲名、定数、音频引用或 offset。欢迎页导入时由对话框提供难度/定数并从文件名初始化曲名；工程保存时 offset 与 lane visibility 进入 manifest。保存 `.spc` 时这些扩展不会写回原生文本。

## 精度

文本时间按毫秒读取，内部转为整数微秒，导出最多保留 3 位毫秒小数。BPM 与 Track 倍率使用百万分之一固定点。`beats` 的 decimal token 直接转换为约分后的 Rational，因此 `0.5`、`3`、`4`、`7` 不会经过浮点丢失。

Field 的内部编辑表示仍是中心/宽度，但插值语义是先计算左右边界，再分别应用 `shape_l` 与 `shape_r`，最后重建中心和宽度。这样可以表达非对称边界运动。

## 损失策略

UTF-8 文本中的未知命令、参数数量错误、未知 Field shape 或其他不能表达的行都不会被静默丢弃。解析结果携带警告，并保存原始行；导出时将其追加到文本末尾。无法解码的非 UTF-8 文件会在进入解析器前被明确拒绝。原始保留行可能不是游戏可接受的命令，因此导出警告必须由调用方展示。
