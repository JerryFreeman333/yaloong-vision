# Windows 离线课堂部署与回退

适用对象为机房 IT、授课教师和课件发布负责人。学生使用发行 ZIP 内的《使用说明.txt》。机器狗和腕部课随同一版本交付。

## 首次部署

1. 在学校软件渠道登记版本、ZIP 大小和 SHA-256。在 Windows PowerShell 执行 `Get-FileHash -Algorithm SHA256 -LiteralPath '.\课堂版.zip'`，将文件名替换为实收文件，并与学校公布的完整校验值核对。
2. 在 Windows x64 学生账号下用「全部解压」打开独立版本目录，例如 `D:\课程 软件\亚龙虚拟仿真-课堂版-版本-win-x64\`。安装盘或共享盘可用于发放，运行时请从本地磁盘启动。
3. 将校方选定的 Edge 或 Chrome 设为课堂默认浏览器，启用 WebGL 2 和图形加速。双击「启动仿真.bat」，在启动窗口显示就绪后访问 `http://127.0.0.1:5318/`。若系统打开了另一浏览器，将该地址复制到指定浏览器。
4. 断开外网，进入两门课。用学生账号检查进度保存和下载目录写入，再建立指向本版 BAT 的机房快捷方式。应用策略若拦截运行，把本版校验值和拦截信息交给校方 IT，按校内软件流程处理。
5. 上课时保留一个启动窗口。同一版可重复双击。下课先保存工单、关闭课程页，再按 Ctrl+C 或关闭启动窗口结束服务。

## 学生记录与回退

- 进度保存在同一台机器、同一账号的浏览器配置中。固定使用上述地址，保留浏览器网站数据。原先以本地 HTML 文件、其他端口或公共站点上课的记录属于各自的浏览器来源。换平台前先导出可留存的工单。
- 从 RC3 开始，腕部会打开上次的练习或考核，两种模式分别保留工单。BPX 整机在同一浏览器的两个标签页打开时，提交和撤销会同步。
- BPX 整机及腕部提示「暂存在当前标签」时，可在同一标签刷新续做。关闭前，在整机页底部点「下载进度草稿」，或在腕部「工单管理」中点「下载续做草稿」。若浏览器同时禁止两种存储，请在刷新前下载。重开后在对应课程导入 JSON 草稿，核对工单编号及当前工序。教师收取的装配记录和成绩工单仍用课程中的导出按钮生成。
- 更新前用当前稳定版保存半成品和已交检工单，记下工单编号、工序及紧固数量，并导出一份可读记录。关闭旧服务，把新包完整解压至新的版本目录，再切换快捷方式。请保留稳定版的 ZIP、校验值、目录和验收记录。
- 新版打开后先核对原工单编号，继续一个操作，关闭再打开核对增量。若启动失败、工位无法操作或进度异常，先保存可导出的工单，关闭新版服务，将快捷方式切回上版 BAT，保留同一浏览器配置和端口，检查新增操作和已交检记录。
- 首个课堂候选版可以用留存的课件做数据兼容演练。正式形成上一稳定版后，使用同一机器上两份真实发行目录演练。后续改变记录格式时，先提供可恢复的备份和迁移，再进行机房更新。
- 学生独立 Windows 账号分别保存进度。共享账号按学校流程导出、交接、清理浏览器数据。清理前由教师核对下载的工单，需要续做时另存该生的 JSON 草稿。

## 启动与显示故障

| 提示 | 处理 |
| --- | --- |
| CL00 启动文件缺失 | 在本地新目录重新完整解压，确认启动器和随包 Python 都存在。 |
| CL01 发行文件校验失败 | 核对校方发布的 ZIP 哈希，在独立目录重新解压后再启动。 |
| CL02 另一版本在运行 | 先保存操作，关闭原启动窗口，再启动所需版本。 |
| CL03 固定端口被占用或不可用 | IT 用 `netstat -ano` 确认 5318 的监听进程和校方端口策略，恢复端口后重试。 |
| CL04 浏览器打开失败 | 保留启动窗口，把显示的地址复制到校方指定浏览器。 |
| 工位提示 WebGL 2 未能启动 | 可先打开 BPX 本地工艺图或腕部工艺卡、就位图解。三维操作和考核需要 WebGL 2。用校方指定浏览器检查图形加速和驱动，恢复后重试三维工位。若设置要求重启浏览器，先保存工单，再从原地址进入。 |
| 工位提示模型或课程数据未能载入 | 点击「重试三维工位」。仍失败时核对整包校验值，并在新目录重新解压。 |
| 重新打开看不到原工单 | 核对电脑、Windows 账号、浏览器配置、普通窗口及网址。腕部可切换练习／考核查看各自工单。保存过 JSON 草稿时，在对应课程导入并核对编号。 |

启动窗口和 `%TEMP%\yalong-classroom.log` 给出平台、端口和诊断信息。提交时附上版本、操作步骤和错误编号。学生工单由教师按课堂流程收取。

## 构建与复核

开发机准备 Node.js 24、npm、Python 3.11 及以上版本，以及完整的腕部构建项目。下载官方嵌入式 Python 或首次填充 npm 缓存需要联网。学生机使用 ZIP 中的 Windows x64 Python。下面的命令从 BPX-Studio 目录执行。

```sh
python3 tools/package_classroom.py build --version 2026.11.22-rc5 \
  --wrist-source '../../亚龙机械臂虚仿/work' --output-dir '../课堂版发行'
python3 tools/package_classroom.py verify \
  '../课堂版发行/亚龙虚拟仿真-课堂版-2026.11.22-rc5-win-x64.zip' \
  --version 2026.11.22-rc5 --sha256 fbac0991b48cf46649c96fc088ae4c590d2b8d0e93ba23ce4b5eaed4739b11a9
```

- `--python-zip` 可指定已缓存的官方 Windows x64 嵌入包。打包器先核对官方包和组件哈希，在隔离目录按两份 npm 锁文件安装、构建并校验成品。构建时请使用与发行版本对应的源码和 `tools/classroom/release-lock.json`。
- 初次取用原腕部工程时，在其 `work` 目录对 `tools/classroom/wrist-classroom.patch` 的绝对路径先运行 `git apply --check`，成功后用 `git apply` 应用同一文件。当前工作区的腕部源码已应用。打包器将核对两门课的输入摘要。
- `manifest.json` 逐项登记路径、字节数和 SHA-256，`LICENSES/清单.txt` 提供第三方组件与资产说明。ZIP 的校验值覆盖清单本身。验证历史包时使用该发行版对应的验证工具和锁文件。
- 更换课程、依赖、Python 或模板后分配新版本号。复核源码摘要、资源白名单与许可，记录变更摘要并从干净目录构建。留存与交付 ZIP 配套的源码快照、锁文件和校验记录。

## 验收命令

在开发机解压 ZIP。将下列占位路径替换为实际路径。使用打包器校验 ZIP 和解压目录后，若该机 5318 空闲，用宿主 Python 启动候选服务。在另一个终端执行浏览器检查。

```sh
python3 tools/package_classroom.py verify '/path/to/extracted-release'
python3 -B '/path/to/extracted-release/launcher/serve.py' --no-browser
```

```sh
node tools/check_classroom.mjs '/path/to/extracted-release'
node tools/check_classroom_rollback.mjs --releases '/path/to/previous-release' '/path/to/extracted-release'
python3 tools/check_classroom_launcher.py
node tools/check_inspection_finishes.mjs
node tools/check_gallery.mjs http://127.0.0.1:5318/bpx/
node tools/check_process_lab.mjs http://127.0.0.1:5318/bpx/
node tools/check_assembly_tray.mjs http://127.0.0.1:5318/bpx/
node tools/check_knee_lab.mjs http://127.0.0.1:5318/bpx/
node tools/check_whole_lab.mjs http://127.0.0.1:5318/bpx/
node tools/check_whole_recovery.mjs http://127.0.0.1:5318/bpx/
node tools/check_graphics_recovery.mjs http://127.0.0.1:5318/ disabled
node tools/check_graphics_recovery.mjs http://127.0.0.1:5318/ retry
```

在腕部工程的 `work` 目录可用 `node qa/course-browser.mjs '/path/to/extracted-release/site/wrist/index.html' --classroom` 验证六步工单，用 `node qa/course-recovery.mjs '/path/to/extracted-release/site/wrist/index.html'` 验证浏览器重启、旧版工单和草稿导入。设置 `WRIST_QA_REPORT_DIR` 可保留六步工单测试中的两种状态样例。

`node qa/course-tray.mjs '/path/to/extracted-release/site/wrist/index.html'` 可复测腕部托盘的点选、旋转缩放，以及螺钉装入和返工后的数量。

在校方允许 PowerShell 脚本的 Windows x64 学生机上，IT 可运行下列脚本核对真实 BAT、捆绑解释器、重复启动和重启。另用资源管理器双击一次，记录实际选用的浏览器及三维画面。脚本测量的是服务开始响应的时间。场景启动时间从双击起算，到学生可实际操作为止。

```powershell
.\tools\check_classroom_windows.ps1 -ZipPath 'D:\课程 软件\课堂版.zip' -ExpectedSha256 '学校公布的64位校验值'
```

## 公开发布范围

学生包只含教学用运行模型和课件。开发用 `bpx.glb`、源码映射和腕部模型导出入口均排除在课堂版之外。课程运行所需 JavaScript 和教学模型可由学生机读取。对外展示素材、仓库可见性、历史文件处置和校方分发渠道，由导师及管理方确认。若决定完整课仅供校内使用，需另外办理公开站点与仓库的发布范围变更，并以未登录访问复核。
