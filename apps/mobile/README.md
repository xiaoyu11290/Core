# Core Mobile

## Core 手机个人版

完成配对后，打开 Core 就能接着上次的主对话或独立会话。点左上角切换项目与会话，点右上角查看任务、子对话和文件。手机与 Mac 共用项目和聊天记录，由 Mac 执行任务。个人版安装后可以拔线使用，无需另配模型密钥、启动 Metro 或部署云服务。

### 安装到 iPhone

如果已经生成个人版工程，直接用 Xcode 打开 `apps/mobile/ios/Core.xcworkspace`。用数据线连接并解锁 iPhone，按提示信任电脑、启用[开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)。选择 **Core** 和自己的 iPhone，按 **⌘R**。如遇签名提示，在 Xcode 的 **Signing & Capabilities** 里启用自动签名，选择自己的 Team。免费 [Personal Team](https://developer.apple.com/help/account/basics/about-your-developer-account/) 的描述文件有效期为 7 天，到期后重新运行即可。

首次从源码生成工程需要 Xcode、Node.js、CocoaPods 和仓库依赖。从仓库根目录运行以下命令。已有其他变体的 `apps/mobile/ios` 目录时，请先移到别处保存。

```bash
cd apps/mobile
vp run ios:personal
open ios/Core.xcworkspace
```

本机只有一张可用的 Apple Development 证书时，脚本会自动选择签名团队。也可以在生成前指定 `T3CODE_IOS_PERSONAL_TEAM_ID` 和唯一的 `T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID`。团队、应用标识和本机 Node 路径只保存在本地生成的工程里。个人版不含远程推送、桌面小组件、共享扩展或在线更新。

### 安装到 Android

将签名后的 [Core-1.3.1-arm64-v8a.apk](https://github.com/xiaoyu11290/Core/releases/download/v0.4.3/Core-1.3.1-arm64-v8a.apk) 传到 ARM64 手机，在「文件」里打开并按系统提示安装。覆盖安装使用同一签名即可保留已配对的电脑。iPhone 和安卓需要分别生成配对链接。

在 Mac 上从源码构建需要 Node.js、仓库依赖、JDK 17、Android SDK 平台 37.0、Build Tools 37.0.0 和项目指定的 NDK、CMake。设置 `ANDROID_HOME` 后在 `apps/mobile` 运行 `vp run android:personal`。公开分发时使用 `CORE_ANDROID_PUBLIC=1 vp run android:personal`，避免写入本机个人中继地址。脚本会重新生成个人版 `android` 工程并把 APK 放到「下载」目录。请妥善备份 `~/Library/Application Support/Core-Android` 内的个人签名文件，勿随安装包分发。日后升级需增大 `T3CODE_MOBILE_VERSION_CODE`，更新 `T3CODE_MOBILE_VERSION`。

### 连接电脑

1. 在 Mac 上打开「设置 → 设备共享与访问」，启用网络访问。切换时 Core 会重启，请先处理好正在进行的工作。
2. 选择局域网时，在「已授权客户端」旁点「创建链接」，先点「只读」，再勾选「操作任务」。这允许手机指挥电脑上的 Agent，执行范围仍取决于项目权限。只看进度时保留「只读」即可。需要直接操作终端、写文件等功能时再单独授权。
3. 手机端点「连接我的电脑」，扫描二维码或粘贴完整的一次性链接。核对地址后点「连接」。请勿将链接或二维码发给他人。
   - **局域网**　两台设备接入同一可信网络，扫 Core 的局域网二维码。按提示允许 iPhone 访问本地网络。
   - **已配置个人中继的 Mac**　在 Mac 的 Core 设置里打开「设备共享与访问 → 外网配对」，生成一次性二维码。手机选择「外网连接」，扫描这张码，核对 HTTPS 地址。只给这条连接授予「查看环境」「操作任务」「读取文件」三项权限。之后可以关闭配对窗口，需要停用时在 Mac 上点「暂停外网」。
4. 已经连过这台 Mac 时，打开「设置 → 设备共享与访问」，点电脑名称，选「添加连接路径」，再扫另一条路径的新二维码。可以点「编辑」调整优先顺序。当前路径断开后，Core 会尝试其他可用路径，权限以「使用中」的路径为准。要取消授权，在电脑的「已授权客户端」中撤销这台手机。
5. 修改已连接手机的权限时，在电脑的「已授权客户端」里找到该手机，点「修改权限」。外网连接可以单独关闭任务操作和文件读取。保存后手机会重新连接，不用重新扫码。多条连接路径需要分别调整权限。
6. Mac 需要保持唤醒且 Core 在运行。临时断线时先保留草稿，等恢复连接再发送。需要手动重试时，从左上角打开会话列表，点「立即重连」。

连接失败时，检查链接是否已过期、Mac 是否在线。在局域网内确认两台设备能互访，手机要使用电脑的局域网地址，不能用 `localhost` 或 `127.0.0.1`。跨网络时也可以使用双方都能访问的私有网络。请勿把本地 HTTP 端口直接映射到公网。

### 在手机上接着做

- 在会话里右滑或点左上角返回列表，左滑可以回到上次打开的主对话或独立会话。点列表上方的项目名切换项目。这里仅列出主对话和独立会话，可在右上角新建独立会话。
- 点对话右上角进入「任务」，可以按状态筛选，也可以搜任务名或编号，如 `#2`。点卡片查看进展、参与者和历史版本，标记完成后还能重开。点卡片下方的「继续对话」或展开参与者，下一条追问会跟进这项任务。
- 「子对话」可以切换执行者，也可回到主对话。「文件」能浏览和搜索项目目录。授予「读取文件」后可预览演示文稿、表格、文档和音视频。大文件需要手动打开，遇到系统不支持的格式可保存后用其他应用查看。
- 安卓内置 PPTX 翻页、DOCX 正文及图片、XLSX 已保存数值的预览。仅在本机解析，适合快速查看。大于 32 MB、旧版 Office 格式或复杂排版请选「用其他应用打开」。iPhone 使用系统文档预览。
- 同一个对话可以参与多项任务。从哪项任务进入，普通追问就归到哪项任务，未发草稿也分别保留。直接打开对话时沿用电脑的默认归属。引用回复和审批仍指向原消息。独立对话不会自动变成任务。
- 「任务」面板顶部的闪电可将快捷指令填入主对话，发送前可以修改。子对话可在同一位置设置或清除默认追问归属。需要确认的操作直接在聊天里处理。
- 在会话列表的「…」里可以管理连接、搜索所有项目的会话、调整项目分工和模型备注。「项目记忆」默认展示长期决定，交付、验收和返工记录放在「执行记录」。更改电脑配置需要在局域网连接上另授「更改环境设置」权限。

## Upstream development guide

> [!NOTE]
> To install the released app from the App Store or Google Play, see [Mobile app](../../docs/user/install.md#mobile-app). This guide covers building it from source.

## Quickstart

> [!NOTE]
> Uses native modules so using Expo Go is not supported. You need to use the Expo Dev Client.

This app has three variants:

- `development`: Expo dev client, installable side-by-side as `T3 Code Dev`
- `preview`: persistent internal preview build, installable side-by-side as `T3 Code Preview`
- `production`: store/release build as `T3 Code`

Run commands from `apps/mobile`.

T3 Connect is optional and disabled in a fresh clone. Public configuration belongs in the
repository-root `.env` or `.env.local`, not an `apps/mobile/.env` file. See
[`../../.env.example`](../../.env.example).

## Development

For simulator, emulator, or Android phone development, boot or connect a device, then install the
native client that matches this checkout before starting Metro:

```bash
vp run mobile:install ios [simulator-udid]
# Or: vp run mobile:install android [emulator-or-phone-serial]
vp run dev:client
```

The device argument can be omitted when exactly one device is booted or connected. The helper
compares this checkout's Expo fingerprint and the installed binary with its last install record,
and reuses a matching client. Otherwise it installs the build for that fingerprint from
`~/.cache/t3code/native-clients/artifacts`, then the shared task cache, and builds only when
neither has it. A build runs in the `Mobile Dev Client` workflow (Blacksmith runners with warm
Gradle and ccache state, and a macOS runner for iOS) when `gh` may dispatch workflows on
`pingdotgg/t3code` and HEAD is pushed; the helper waits for the client in the shared cache.
Otherwise, or when HEAD lacks your native edits or `T3_NATIVE_CLIENT_BUILD=local` is set, it builds
on this machine. Main's client is built there on every native change, so most checkouts hit. One iOS simulator build serves every iPhone and iPad simulator, and one APK per
ABI (x86_64 or arm64-v8a) serves every emulator and phone of that ABI. Build output goes to the
log file it prints (`T3_NATIVE_CLIENT_VERBOSE=1` streams it instead). Builds are shared back when
your task-cache login (`bash infra/task-cache/install.sh`) can write. `T3_NATIVE_CLIENT_CACHE=read`
skips the upload and `off` skips the shared cache. Physical iPhones still use `vp run ios:dev`.

`--session <name>` installs into an agent-device session opened elsewhere, such as a device pool
or a cloud simulator, instead of a local device: `vp run mobile:install android --session pool-1
--metro http://<this-machine>:8081`. It uses only the cached build (x86_64 by default; `--abi`
for ARM) and fails with the next step when no machine has built this fingerprint yet.

For a read-only decision, run `node ../../scripts/mobile-native-client.ts check <ios|android>
[device]`: exit 0 means compatible, 2 means an install is needed, and 1 means an operational error.
An externally installed client is unverified until the helper installs it once.

Start Metro for an already verified dev client:

```bash
vp run dev:client
```

Metro keeps its transform cache between ordinary starts. If the cache itself is causing stale or
invalid output, clear it for one development-client start:

```bash
vp run dev:client:reset
```

Run that reset once after installing or changing the Uniwind dependency patch. Cached transforms
can otherwise reference its previous pnpm package path. Ordinary Metro starts still keep the cache.

Component edits use Fast Refresh. See [mobile development lifecycle](../../docs/internals/mobile-development.md)
before changing runtime ownership or refresh behavior.

Build and run the local iOS dev client:

```bash
vp run ios:dev
```

After changing a native dependency patch, rerun CocoaPods before rebuilding an existing iOS
project. pnpm gives each patch hash a new package path; Pods can otherwise keep compiling the
previous directory.

If your Xcode account only has a Personal Team, use a bundle identifier you control and opt into the
reduced-capability local build. Personal Team builds omit the widget and share extensions, push
entitlement, and native Sign in with Apple entitlement; builds without this opt-in are unchanged.

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.t3code.dev \
vp run ios:dev
```

Build and install a self-contained Release app that does not need Metro:

```bash
vp run ios:release
```

The Personal Team equivalent also needs a unique bundle identifier:

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.t3code \
vp run ios:release
```

Build and run the local iOS preview app:

```bash
vp run ios:preview
```

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
```

Run static checks for mobile native code:

```bash
node ../../scripts/mobile-native-static-check.ts
```

The native lint task runs SwiftLint for Swift plus ktlint and detekt for Kotlin. Missing native tools are reported as warnings and skipped locally. CI installs the default toolset from `apps/mobile/Brewfile` before running the native checks.

## EAS Builds

Preview and production variants use Expo fingerprinting so OTA updates only reach binaries with matching native dependencies, config plugins, and patches. CI uses the `preview:dev` profile to reuse a compatible native build when possible.

The development variant uses `appVersion` to avoid recalculating the native fingerprint for each Metro launch manifest. `MOBILE_VERSION_POLICY` can override either default. If you distribute a custom Release build with the development identity and publish OTA updates to it, set `MOBILE_VERSION_POLICY=fingerprint` for both its build and updates. Changing the runtime policy requires a native rebuild for OTA matching; an existing dev client can still load local Metro bundles.

For preview or production EAS environments, set `T3CODE_CLERK_PUBLISHABLE_KEY`,
`T3CODE_CLERK_JWT_TEMPLATE`, and `T3CODE_RELAY_URL`
as EAS environment variables. Expo config maps the canonical values into the mobile build.

Create a PR preview dev-client build manually:

```bash
vp run eas:ios:preview:dev
```

Create a cloud dev-client build:

```bash
vp run eas:ios:dev
```

Create a persistent preview build:

```bash
vp run eas:ios:preview
```

Android equivalents:

```bash
vp run eas:android:dev
vp run eas:android:preview:dev
vp run eas:android:preview
```
