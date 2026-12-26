# AI 写真创作工作台 · T8

**当前源码 v2.5.1** · [更新日志](CHANGELOG.md) · [工作台使用指南](docs/AI写真创作工作台.md) · [已发布 v2.5.0](release-notes/2.5.0.md)

把**人像、服装和姿势**组合成一套角色参考，在同一工作台配置模型、批量出图、对照成片并复用素材。项目由 T8 在 Anhao 的《AI 姿势图库中文版》基础上修改。

真真 AI 和 RunningHub 支持「保存为待提交」；在结果区勾选任务后，再点「只提交选中的 N 项」。暂停新提交不会暂停已接单任务的跟踪；重新允许后不会自动补发。生成前可展开「参考图发送清单」核对槽位、服装/姿势视角和拼图。若调整参考导致手写图号错位，工作台只提醒，不自动改词。

**[下载 v2.5.0 Windows x64 完整离线包](https://github.com/T8mars/AI-Pose-Workbench-T8/releases/download/v2.5.0/T8-Pose-Workbench-2.5.0-win-x64.zip)** · [含公开图库的 Windows 整合包](https://github.com/T8mars/AI-Pose-Workbench-T8/releases/download/v2.5.0/T8-Pose-Workbench-2.5.0-public-gallery-win-x64.zip) · [发行说明](https://github.com/T8mars/AI-Pose-Workbench-T8/releases/latest) · [快速上手](#快速上手) · [免责声明与素材说明](DISCLAIMER.md)

**v2.5.1 开发版**：新增角色设定库、图库多词搜索与单视角跳过。写真导演支持试拍续拍、限制本次新发和桌面逐张存图。选片可固定左图、框选返修；3D 可查手脚锁点和支撑。侧栏底部可查历次更新。上方下载仍是 v2.5.0，不能用它测试这些新功能。

**v2.5.0 已发布**：在合成台选择人像后打开「发型设置」，用同一套配方试戴不同发型。长时间使用时，可在「存储与性能」限制预览缓存或开启低内存模式。桌面版异常退出后可选择恢复草稿或低内存启动。

> 图库含部分 18+ 参考素材，默认由安全模式隐藏。**代码的 MIT 许可不覆盖图库图片及第三方原始数据**。请先阅读[免责声明与素材说明](DISCLAIMER.md)；上游文件原样保留。

![Windows 桌面版合成台，左侧为参考图、模型和提示词，右侧为批次结果](docs/screenshots/studio.webp)

*Electron 桌面版实拍。示例配方包含人像、服装和姿势，右侧显示下文的 ImageGen 示例成片，可打开对照、下载。*

## 离线 3D 摆姿与完整主档案

在内置人体的「姿势预设」中，可按舞蹈与拉伸、运动与平衡、地面支撑和手势分类，或输入中文、英文关键词。点「应用预设」后仍能拖动或旋转骨骼、撤销和重做；只更改编辑中的人体，不自动替换合成台参考。应用预设会自动把整个人体纳入观察视口，若要用这个机位输出，另点「采用当前视角」。

在「动作姿势库」或合成台的姿势卡旁打开 **3D 摆姿**。不用安装 ComfyUI，也不必下载人偶；拖动手腕、脚踝，或选中关节后切换「旋转」，用鼠标拖动来转头、侧倾或拧腕；也可按轴精调。观察镜头和输出机位独立。「使用此姿势」仅送入一张定稿参考图，不生成、不上传模型。可另存至自定义姿势或一次保存五视图。导入支持自包含 GLB；静态和未映射的模型仅用于构图，不能凭骨名猜映射。

手动分发以**完整主档案 ZIP**为准：便携程序内嵌可摆姿人体，ZIP 另外保留原始 CC0 人体形变文件及许可证。单文件不方便传输时，可用同内容的分卷（全部放在一起，用 7-Zip 打开 .001）。旧便携版先用签名清单验证小型分卷下载器，它会续传并校验全部卷和最终 EXE；旧网页启动器仍走完整网页更新包。

维护者在构建并验证便携 EXE 后执行：`npm run desktop:main-archive -- --model-source <已核验的模型及许可目录> --out <新输出目录>`。打包器要求原始人体 SHA 匹配，生成完整 ZIP、分卷与哈希表，再做缺卷测试和解压逐文件校验。不要把个人图库、私有泳装、SKILL 或密钥放入分发表。


## 从参考图到成片

| 人像参考 | 服装参考 | 姿势参考 | 示例成片 |
| --- | --- | --- | --- |
| 锁定人物的脸部与发型 | 指定外套、内搭和配饰 | 指定走姿和重心 | 结合角色参考、场景与光线 |

<p align="center"><img src="docs/screenshots/reference-to-result.webp" width="740" alt="左上是人像，右上是穿搭，左下是走姿白模，右下是结合三项参考的街拍示例"></p>

*上图由 ImageGen 制作，用于演示参考图与成片的对应关系。实际出图取决于所选模型、输入素材及提示词。*

## 快速上手

### 1. 打开桌面版并初始化图库

1. 在 [Releases](https://github.com/T8mars/AI-Pose-Workbench-T8/releases/latest) 下载完整离线包 `T8-Pose-Workbench-2.5.0-win-x64.zip`，解压后运行里面的 EXE。适用于 Windows 10／11 x64，解压式便携版，双击 EXE 即可打开，无需单独安装 Node.js、Git 或浏览器。
2. 首次可选 **先用随包图库**，不联网也能选图、预览并复制提示词。需完整图库再选 **同步原版图库**，保持联网并预留约 2 GB 可用空间。已有完整图库时，点 **选择已有图库**，指定同时含有 `data`、`img`、`thumbs` 的项目根目录。
3. 初始化完成后自动进入合成台。下次打开会继续使用已经选定的图库；在随包模式可随时返回设置，完整图库不会被覆盖。

**更新**：从 v2.1.0 起，便携版每次启动都会检查本仓库的稳定版。发现新版时先显示更新日志；选择「暂不更新」不会下载。确认后会验签和校验文件，再让你选择重启或稍后启动。新旧 EXE 共存；更新后请使用新版 EXE（有旧快捷方式则改指新版）。v2.0.0 用户可先从发行页手动下载最新版。

使用原浏览器启动器（`AI姿势图库.exe` 打开 `http://127.0.0.1:4173`）时，新流程先「下载更新」，校验完成后显示「尚未安装」，再选「安装并重启」。新构建在原地址启用，浏览器 API 配置、自定义图库和历史不会迁移或重置。未确认的提交会阻止重启。选择「稍后安装」不会重复下载；没有浏览器更新包的发行版不会被当作已安装。旧启动器需先有支持新版更新清单的本地运行时。

<p align="center"><img src="docs/screenshots/first-run.webp" width="750" alt="首次启动可同步原版图库或选择现有图库目录"></p>

### 更换内置图库磁盘与备份（Windows 桌面版）

- 进入 **API 配置 → 图库存储** 查看实际位置。选择 **更改图库路径** 后，工作台在所选目录创建一个独立的 T8-Gallery 子目录；先复制并逐文件核对 SHA-256，再切换路径，最后清理校验一致的应用自管旧文件。请在完成前保持工作台运行，并为复制预留空间。
- 手动指定的外部图库可能还被其他程序使用，因此原目录保留。EXE 中随包的只读图片不会被修改；迁移后可从新位置读取独立副本。
- **导出图库** 保存 .t8gallery.tar.gz 备份，**导入图库** 校验后恢复到新目录，不覆盖旧图库。新机初始化也可以直接导入。备份只包含内置图库的数据和图片，不含自定义图库、生成历史或 API Key，恢复需要一致的内置目录版本。

### 迁移个人素材和草稿

在「API 接口配置 → 个人换机包」勾选要迁移的自定义人像、服装、姿势和命名草稿，生成 ZIP。在另一台设备选择「导入个人换机 ZIP」，核对预览，再确认写入。已存在的项目不覆盖；缺失引用默认跳过受影响草稿，也可明确选择保留空槽。不会迁移内置图库、私发套装、历史、待处理的任务、地址或 API Key；不带草稿附图与 ComfyUI 工作流文件。归档含个人资料，请只发给有权限接收者。

### 2. 配置生图渠道

- **真真 AI**位于协议列表首位，也是初始默认渠道。进入「API 接口配置 → 真真 AI」填写自己的 API Key，返回「合成台」选择模型 ID。新任务连接 `https://www.zzai.app`。[API 注册](https://api.seedance.nz/sign-up?aff=5f4w)
- **ComfyUI** 要先启动本机服务。在工作台「API 配置 → 本地 ComfyUI」填入 ComfyUI 实际监听的端口，不需要改跨域设置。Windows 自动识别只验证已经监听的 ComfyUI 进程；有多个可用端口时，请自行选择。导入 API 格式的工作流 JSON 后，将人像、服装、姿势槽位绑定到对应的载图节点，再运行工作流检查。[ComfyUI 接入说明](docs/comfyui-local.md)
- Google Gemini、OpenAI、DashScope、火山方舟和 PixAI 可在各自设置中填写地址和密钥。参考图数量、尺寸和可调参数随模型变化，以当前模型的界面提示为准。

### 3. 选图、写提示词、生成

1. 点「参考图组合 → 从图库选择」。在弹窗内切换人像、服装、姿势，搜索或按分类筛选，点图片即可填入对应槽位。点「完成」回到当前配方。
2. 三个槽位分别支持上传。常用素材可在各自图库的自定义分类中维护。内置姿势提供白模和深度图，自定义姿势使用上传原图。模型支持时，可继续拖入或粘贴附加参考。
新增内置素材可直接搜索：P080「踏台回望」、梅酒红穿搭，以及中式中分直发、日系短波波、中式侧肩低马尾、日系偏分短波波、韩系锁骨外翻。合成台三类下拉都提供「最新」。

3. 选择模型与画风预设，按需展开「高级参数」。例如要做街拍，可以写「保留人像的脸部和发型，按服装图还原搭配，沿用姿势图的走路动作，在傍晚的现代建筑外拍全身照」。
4. 真真 AI、RunningHub 国内及海外支持每批 **1／2／4／8 张**，运行中可以追加批次。每批会固定提交时的参考、模型、参数和提示词。工作台同步显示提交及运行状态，实际处理速度由渠道决定。

RunningHub 的「循环生成」支持「随机换样」或「指定姿势」。指定模式中先固定人像、服装，再从图库加入 3–10 个姿势、调整顺序和白模/深度；每轮正常保存结果后才提交下一轮。自定义提示词原样保留。

![合成台内打开图库弹窗，可按人像、服装、姿势切换并直接填入配方](docs/screenshots/gallery.webp)

### 4. 下载、对照和复用

- 出图后可单张下载，或将一批成功结果打包下载。单张失败时可单独重试。
- 在「历史记录」按配方名称、模型或提示词查找。打开记录可对照该次参考图，将成片或参考图发送回人像、服装、姿势或附加参考槽位。
- 重新打开工作台后，已知任务编号可继续查询。显示「提交结果未知」时，可在渠道后台核对任务编号，再使用「按编号恢复（只查询）」。

![历史记录详情，左侧放大示例成片，右侧可选择当次参考和回填位置](docs/screenshots/history.webp)

- 若批次已经取得图片，但写入历史失败，可用「另存这张成片」直接下载；关闭页面后尝试「查询原任务」，不要重发。服务端的临时图片可能过期，找不回时会明确提示。

### 5. 发布到真真 AI 画廊

在合成台的单张生成结果、批次结果或历史记录点击 **发到画廊**。预览成图，核对作品标题、公开提示词和模型，再点 **确认公开发布**。作品归属于当前配置的真真 AI API Key 持有者。

在侧栏打开「真真 AI 画廊」，可查看本机发布进度、读取「我的作品」，或进入官方公开画廊。发布成功后可打开专属作品链接。

<details>
<summary><strong>查看真真 AI 模型 ID</strong></summary>

| 系列 | 模型 ID |
| --- | --- |
| Seedream 图生图 | `dola-seedream-5.5-i2i`、`dola-seedream-5.0-flash-i2i`、`dola-seedream-5.0-pro-i2i` |
| Image G | `zhenzhen-image-g-v2.6-lowprice`、`zhenzhen-image-g-v2.5-lowprice` |
| Nano Banana | `zhenzhen-image-nb-2.1-lowprice`、`zhenzhen-image-nb-pro` |
| GK 编辑 | `zhenzhen-image-gk-v2-edit`、`zhenzhen-image-gk-v15-edit` |
| Qwen Image | `qwen-image-global-2.1`、`qwen-image-3.0-global-i2i` |
| MiniMax / MAI | `minimax-h3-image`、`mai-image-2-7-flash` |

</details>

### 保存草稿、对比和整理成片

- **草稿架**：在合成台最多保存 12 份命名草稿。恢复前先预览；同名覆盖和删除都需确认。草稿只存当前设备，不保存 API Key 或连接地址。
- **成片 A/B**：在历史记录选两张已有成片，可并排或用滑杆查看，不会补跑任务或公开发布。
- **下载本批保留图**：在结果中先标记要保留的成片，再单独下载这些图的 ZIP；也可以继续下载整批。

- **作品资料包**：从历史详情打包一张成片和勾选的本机参考图。提示词默认关闭，启用后可先检查过滤预览。图片重新编码为 PNG，不保留源文件名、EXIF 或原始任务。导入先校验再预览，确认后才写入本机历史，不会重新生成或发布。校验可发现损坏，不验证作者或授权真伪。

## 常见问题

| 遇到的情况 | 可检查的项目 |
| --- | --- |
| 首次同步失败 | 确认能访问 GitHub 且磁盘有剩余空间，点「同步原版图库」重试。也可以选择已下载的完整图库目录。 |
| 生成时报密钥或余额错误 | 在对应渠道后台检查密钥、余额和模型权限，再回设置页核对渠道。 |
| 参考图数量超出限制 | 查看模型参数区的参考图要求，调整素材数量或切换模型。 |
| 找不到之前的历史或自定义素材 | 历史、配置和自定义素材随桌面版或浏览器的本地用户数据保存。切换浏览器、应用或用户配置时会使用各自的数据。 |
| Windows 提示发布者未知 | 便携版未进行 Windows Authenticode 签名。初次下载请使用此仓库 Releases 并校验 SHA-256；应用内更新另用内置 Ed25519 公钥校验签名，不依赖本机 API Key。 |

<details>
<summary><strong>从源码运行与打包</strong></summary>

开发环境需要 Node.js 22.12+、pnpm 10 和 Git。

```bash
git clone https://github.com/T8mars/AI-Pose-Workbench-T8.git
cd AI-Pose-Workbench-T8
pnpm install --frozen-lockfile
pnpm assets:sync
pnpm build
pnpm preview --host 127.0.0.1 --port 4173 --strictPort
```

预览入口为 [本机合成台](http://127.0.0.1:4173/studio)。

在 Windows x64 上运行 `pnpm desktop:build` 构建 Electron 便携版，产物位于 `release/`。打包所需的渲染器和本地代理会随应用构建。首次启动时从原项目同步图库，或由用户指定已有图库目录。

维护者发布时，先构建便携版，再为该版本准备 release-notes 文件。用本机受保护的签名私钥路径设置 T8_DESKTOP_SIGNING_KEY_FILE（不可提交或打包），执行 pnpm desktop:sign-release，把版本 EXE、对应的 `*-legacy-web.tar.gz`、`windows-x64-update.json`、`windows-x64-update.sig` 及 EXE 的 SHA-256 校验文件作为同组附件，核对两个包均匹配签名清单后再公开 Release。普通开发构建不需要私钥。

发行时用 pnpm desktop:budget 检查实际 Windows EXE，再用 pnpm desktop:budget --all 检查 Windows 及旧启动器两类附件。签名脚本也会拒绝超出历史兼容上限的附件。Windows Chromium 自带语言资源只保留中、英、泰回退所需文件，图库媒体不裁剪。若图库源数据没变，可用 scripts/reuse-release-media.py 复用此前验过哈希的发行媒体，并把候选发布目录作为 T8_RELEASE_DIST 同时传给打包和签名脚本；图库有变时必须重新生成并校验。

发行构建可将 `T8_DESKTOP_PACK_PYTHON` 指向已安装 Pillow（含 WebP）的 Python 解释器。优化只改便携包的临时副本，保留资源格式和分辨率；源码图库不变。发布前需确认便携 EXE 不超过现有自动更新器支持的 350 MiB，并核验签名和校验文件。

</details>

## 来源、使用说明与致谢

T8 在 Anhao 的 [AI 姿势图库中文版](https://github.com/anhao/ai-pose-gallery-zh) 基础上修改。感谢 Anhao 的中文整理与开发，也感谢ギア、たき AI 及其他素材作者。

原版使用说明与免责声明已保留，也可从应用侧栏进入「使用指南与免责声明」。软件与图库素材分别适用各自的许可条件，请在使用前查阅。[原版使用说明与免责声明](UPSTREAM_README.md) · [许可证与素材范围](LICENSE)

## T8 资源

| 类型 | 链接 |
| --- | --- |
| 视频与动态 | [B站](https://space.bilibili.com/385085361) · [YouTube](https://www.youtube.com/@T8star-Aix/) |
| 在线服务 | [API 注册](https://api.seedance.nz/sign-up?aff=5f4w) · [在线 AI 应用](https://www.runninghub.ai/zh-cn/user-center/1907375370302308353/userPost?inviteCode=rh-v1121) |
| 本地安装与模型 | [ComfyUI 整合包](https://pan.quark.cn/s/264edb7e36bd) · [模型网盘](https://pan.quark.cn/s/c9c267081fbf) · [Hugging Face](https://huggingface.co/t8star) |

## 维护者：内置图库入库预检

要求 Python 与 Pillow。提供明确授权的单张最终图和 JSON 清单；姿势还须另选独立的灰度深度图。预检只在仓库外的新目录生成候选图、审核报告和可应用的补丁，不改当前图库，也不会推送。

在项目目录运行：

    python scripts/preview-catalog-import.py --manifest D:/Review/portrait.json --image D:/Review/portrait.png --out D:/Review/catalog-candidate

人像清单示例（ID 全局唯一，评分人工填写且须严格高于 8.6）：

    {
      "kind": "portrait",
      "id": "T8-ASSET-PORTRAIT-001",
      "title": "正脸短发",
      "hairLength": "短发",
      "hairStyle": "齐下巴短发",
      "score": "8.72",
      "rights": {
        "author": "作者名",
        "license": "written-permission",
        "evidence": "AUTH-001",
        "redistributionAllowed": true
      }
    }

其他类别同样填写 kind、id、title、rights：
- 服装：kind 为 costume，填写 category、tags 和布尔值 sensitive。
- 姿势：kind 为 pose，填写 system、number、category、angle；命令加上 --depth 和单独的深度图文件路径。同组可依次添加不同视角。

先审核 review.json 和 candidate，再决定是否手工应用 catalog.patch。补丁只适用于同一个索引版本。公开补丁记录作品署名和许可类型；原清单、源文件名和本地授权凭证不会写入补丁。维护者负责确认实际授权和署名要求。

## v2.2.11：安装与更新
参见 [发行说明](release-notes/2.2.11.md)。完整 ZIP 与同版全部分卷二选一。Windows 更新器先下载受签名保护的引导程序，再校验分卷、整包与实际 EXE；旧网页启动器使用签名网页整包。
