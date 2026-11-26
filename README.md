# AI Pose Workbench · T8

整合人像、服装和姿势参考的 AI 角色合成工作台。支持在合成台内选图、分批生成、自定义素材，以及从生成历史回填参考图。

## 本地运行

需要 Node.js 22.12+、pnpm 10 和 Git。

```bash
git clone https://github.com/T8mars/AI-Pose-Workbench-T8.git
cd AI-Pose-Workbench-T8
pnpm install --frozen-lockfile
pnpm assets:sync
pnpm build
pnpm preview --host 127.0.0.1 --port 4173 --strictPort
```

打开 [本机工作台](http://127.0.0.1:4173/studio)，在「API 接口配置」填写自己的 Key，或接入本机 ComfyUI。图库素材从原项目同步，沿用各自的来源和使用条件。

## 来源与致谢

T8 在 Anhao 的 [AI 姿势图库中文版](https://github.com/anhao/ai-pose-gallery-zh) 基础上修改。感谢 Anhao 的中文整理与开发，以及ギア、たき AI 和其他素材作者。

请阅读 [原版使用说明与免责声明](UPSTREAM_README.md) 和 [许可证及素材范围](LICENSE)。

## T8 资源

[B站](https://space.bilibili.com/385085361) · [YouTube](https://www.youtube.com/@T8star-Aix/) · [API 注册](https://api.seedance.nz/sign-up?aff=5f4w) · [在线 AI 应用](https://www.runninghub.ai/zh-cn/user-center/1907375370302308353/userPost?inviteCode=rh-v1121) · [ComfyUI 整合包](https://pan.quark.cn/s/264edb7e36bd) · [模型网盘](https://pan.quark.cn/s/c9c267081fbf) · [Hugging Face](https://huggingface.co/t8star)
