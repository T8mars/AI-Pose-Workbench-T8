# 便携版分卷更新

构建机先按正常流程生成**真正的**便携 EXE，再用 `package-main-archive.py` 打包离线主档案。在 Windows 用 `build-update-bridge.ps1 -ArchiveDirectory <主档案目录> -OutputDirectory <全新的更新附件目录>` 固化主档案、分卷及最终 EXE 的名称、长度、SHA-256。将 `T8_UPDATE_ASSET_DIR` 指向附件目录，按原流程用外部私钥运行 `sign-desktop-release.mjs`。签名内容是引导程序的哈希及网页包哈希；引导程序内置不可替换的分卷清单。脚本不上传签名私钥。

Release 同时提供完整 ZIP、全部分卷、引导 EXE、签名更新清单/签名和兼容网页包。离线手工安装选择完整 ZIP 或全部分卷，运行包里的完整 EXE；Release 页面同名的小 EXE 是分卷下载器。由旧版「重启到新版」启动它后再下载大文件，不要只保留小 EXE 当离线安装包。缓存位于当前用户的 LocalAppData/T8-Pose-Workbench/verified-releases。损坏或缺卷不会执行新版，不覆盖旧 EXE；重新运行可复用完整分卷，也可以把全部分卷放在引导 EXE 旁边。旧网页启动器只支持完整网页包，不解析分卷。
    
测试：用空目录和 `--parts-dir=<卷目录> --cache-dir=<测试缓存> --prepare-only` 调用本版编译的程序，检查退出码与提取后 EXE 的实际 SHA-256。成功、缺卷、错卷、再次离线启动分别测试；不要用生产用户配置做测试。
