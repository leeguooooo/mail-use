<h1 align="center">mail-use</h1>

<p align="center"><strong>在终端里查邮件，先预览要改动的内容。</strong></p>

<p align="center">
  <a href="README.md">English</a> · <a href="#支持的邮箱">支持的邮箱</a> · <a href="#安装">安装</a> · <a href="#配置邮箱">配置</a> · <a href="#常用命令">常用命令</a>
</p>

支持 Gmail、QQ、163、iCloud 和其他 IMAP/SMTP 邮箱。配置好账号后，先列出账号，再查看最近的邮件。以下命令不会发送或删除邮件。

```sh
mail-use account list --json
mail-use email recent --format compact --json
```

发送、移动、标记和删除操作默认只预览。核对目标和内容后，再加 `--confirm` 执行。


属于 [`*-use` 家族](#-use-家族)，这些工具各自把 agent 的手伸到一个真实的东西上。

### 为什么不自己写段 IMAP 脚本

- **输出是稳定的 JSON 契约，不是给人读的文本。** 每个响应都带 `success`，失败带
  `error_code`，取值来自固定的一组（`auth_failed`、`folder_not_found`、`imap_error` 等）。
  契约写在 [`docs/CLI_JSON_CONTRACT.md`](docs/CLI_JSON_CONTRACT.md)。
- **它会告诉你什么时候可能不准。** 走缓存的读取会报 `from_cache`、`cache_age_seconds`、
  `cache_stale`；快照旧到说明同步已经停了，它就拒绝拿这份数据回答，改走实时 IMAP。
  空收件箱不会被当成"确实没新邮件"。
- **删和发要你点头。** `delete` / `mark` / `move` / `send` 先返回预览，按账号和文件夹分组，
  附样本主题，加 `--confirm` 才动手。`--all-folders` 默认跳过已发送、草稿、垃圾邮件、废纸篓。
- **为 token 预算做过取舍。** `--format compact` 只留十个值得扫的字段，20 封邮件从
  8846 字节降到 6189。`--with-preview` 让列表一趟带回正文片段。批量 `show` 复用一条 IMAP 连接。
- **快到可以放进循环里调。** 常驻 daemon 池化 IMAP 连接，后台同步到本地 SQLite，
  连续五次 `email list` 从 25 秒降到 0.83 秒。
- **也能走 MCP。** `mail-use mcp config --json` 打印可直接粘贴的配置，server 暴露 16 个工具，
  dry-run 的默认行为一致。

> 本项目原名 **Mailbox**，现改名 **mail-use**。命令换成 `mail-use`，旧的 `mailbox` 仍然可用；
> `~/.config/mailbox` 下的账号配置和缓存数据库不动。

## 支持的邮箱

163 / 126、QQ、Gmail、iCloud、Yahoo、Fastmail、139，腾讯、网易、阿里、飞书和 Google 的企业邮箱，
以及其他能用密码登录的 IMAP+SMTP 服务器。不支持 Outlook / Hotmail / Microsoft 365，微软不再接受密码登录。

搜索在各家的行为不一样，CLI 会照实说明：Gmail 走 `X-GM-RAW`，正文由服务端搜；
QQ、163、Outlook 的 IMAP TEXT 搜索是坏的，`--query` 只能退化成匹配主题和发件人。
在这几家用 `--from` / `--subject` 结果才可预期。

## 安装

### 一行 curl

```bash
curl -fsSL https://raw.githubusercontent.com/leeguooooo/mail-use/main/install.sh | sh
mail-use --help
```

从 [GitHub Release](https://github.com/leeguooooo/mail-use/releases/latest) 拉对应平台的二进制
（macOS arm64/x64、Linux x64/arm64），校验 sha256 后装到 `~/.local/bin`。锁版本用
`MAIL_USE_VERSION=v2.11.2`，换目录用 `MAIL_USE_INSTALL_DIR=...`。拿不到 `.sha256` 就中止安装
（`MAIL_USE_INSECURE=1` 可跳过缺失的校验文件或工具）。即使设置了该变量，摘要不符、重复、校验程序报错或没有输出摘要都会中止安装。每个 tarball 还带签名的构建溯源：
`gh attestation verify mail-use-<target>.tar.gz --repo leeguooooo/mail-use`。

没有 npm 包。只走 GitHub Release 二进制：发版不用 `NPM_TOKEN` 和 2FA，
装的人也不需要 Node。改名前的 `@leeguoo/mailbox-cli` 停在旧版本，不再更新。

### 升级

```bash
mail-use upgrade --check        # 有没有新版本（`mail-use 3.3.1 -> 3.3.2`）
mail-use upgrade --check --json # 同样的检查，输出 JSON：name、current、latest、update_available、skills、install_channel、checked_only
mail-use upgrade                # （--json 只改输出格式，照样升级）只升 CLI：下载、校验 sha256、核对新二进制版本、原子替换、重启 daemon
mail-use upgrade --skills       # 同上，再刷新本工具自己的 skill（CLI 已是最新时只刷 skill）
mail-use upgrade --tag v3.1.0   # 装指定版本（回滚也走这个）
```

退出码 `0` 表示命令正常完成（有新版本不算错误）；`2` 表示检查、下载或校验失败（已装的二进制原样保留）；
`1` 表示这份安装归 Homebrew、npm 或源码检出管，拒绝升级并打印对应命令，或者有 skill 没刷新成功。

不带 `--skills` 的 `upgrade` 只列出找到的 skill 和刷新它的命令，不动它们。`upgrade --skills` 才刷新：Claude Code 插件（执行
`claude plugin update mail-use@leeguooooo-plugins`，`claude` 不在 PATH 上就打印出来）、
链到 `~/.agents/skills`、`~/.claude/skills` 或 `~/.codex/skills` 的 git 检出
（`git pull --ff-only`，不强推）、`npx skills add` 复制的目录（打印
`npx skills update mail-use`，由你来跑）。

其他命令每天最多查一次新版本（缓存在 `${XDG_CACHE_HOME:-~/.cache}/mail-use/update-check.json`，
超时 2 秒，失败不出声），有新版时往 **stderr** 打一行，stdout 的 JSON 不受影响：
`mail-use 3.3.2 is available (you have 3.3.1). Upgrade: mail-use upgrade`。设置 `CI`、
`MAIL_USE_NO_UPDATE_CHECK` 或 `USE_NO_UPDATE_CHECK` / `USE_NO_AUTOUPDATE` 任意一个即可关闭。

daemon 在跑的时候会替你留意新版本：每天一次对 GitHub releases API 的匿名 GET
（`MAILBOX_UPDATE_CHECK_HOURS`，设 `0` 关闭），结果出现在
`mail-use daemon status --json` 的 `update` 字段。它只报告，不下载也不安装。

`upgrade` 不会自动执行，也不会自己在后台跑：一个悄悄替换自身可执行文件的工具是供应链
意外，不是便利。发布的 `.sha256` 缺失或对不上、新二进制报的版本不对，都拒绝安装；
Homebrew、npm 或源码检出的安装直接拒绝运行。重跑 `curl … install.sh | sh` 效果一样。

### 装成 AI Skill（Claude Code / Cursor 等）

```bash
# 项目级，装到 ./.claude/skills/mail-use
npx skills add leeguooooo/mail-use --skill mail-use

# 用户级，装到 ~/.claude/skills/mail-use
npx skills add leeguooooo/mail-use --skill mail-use -g
```

Skill 默认 `mail-use` 已在 PATH 上，所以先跑上面的 curl 安装。想再快 5-30 倍就装常驻进程：
`mail-use daemon install`。

### MCP server

```bash
mail-use mcp config --json   # 打印可直接粘贴的 mcpServers 配置
```

### 从源码开发

```bash
pnpm install
pnpm test
pnpm build:binary
```

## 配置邮箱

```bash
mail-use account add me@example.com
```

它会找到服务器，说明这个邮箱要哪种授权码、去哪里拿。粘贴时不显示，登录成功并读到最近一封邮件的标题后才保存。
不认识的域名依次查 DNS、Mozilla 的公共邮箱配置库和域名自己公布的配置，对外只发域名。
微软的邮箱（Outlook、Hotmail、Microsoft 365）要在网页上授权，mail-use 还不支持。

```bash
mail-use account plan me@example.com --json   # 只查不改，给程序用
mail-use account remove me@example.com        # 加 --confirm 才真的删
```

在 Mac 上，授权码存进登录钥匙串，`auth.json` 里只记它的名字。`--store bitwarden` 存进
[bitwarden-use](https://github.com/leeguooooo/bitwarden-use) 打开的密码库，`--store file` 以明文存进 `auth.json`，
其他系统默认也是这样。以前加的账号不变，想搬过去就用 `account add --force` 重加一次。
钥匙串能避免授权码跟着备份和误传的文件出去，挡不住以你的身份运行的程序。

配置文件位置：

- 账号：`~/.config/mailbox/auth.json`
- 其他配置：`~/.config/mailbox/config.toml`

## 和苹果「邮件」互通

mail-use 给 AI 用，「邮件」给人用，两边连同一个邮箱，账号配一次就够：

```bash
mail-use apple-mail status    # 看两边各有哪些邮箱
mail-use apple-mail           # mail-use 的账号加到「邮件」：系统设置自动打开，点「安装」即可
mail-use apple-mail import    # 「邮件」里的账号加到 mail-use：每个邮箱粘贴一次授权码
mail-use account add          # 两边都没有时，从这里开始
```

完整步骤、各邮箱授权码在哪里拿、常见问题：[docs/guides/apple-mail.md](docs/guides/apple-mail.md)。

## 常用命令

```bash
# 全部账号里最新的验证码，一趟实时拉取
mail-use code --json

# 交互式
mail-use

# 列出账户
mail-use account list --json

# 列出未读邮件（默认优先缓存；--from 缓存侧按发件人过滤）
mail-use email list --unread-only --limit 20 --json
mail-use email list --account-id my_account_id --from "newsletter" --json

# 查看邮件详情（响应包含 list_unsubscribe）
mail-use email show 123456 --account-id my_account_id --json

# 谁发得最多；退订（不带 --confirm 只预览）
mail-use email senders --since 90d --json
mail-use email unsubscribe my_account_id:INBOX:123456 --json

# 标记已读（建议先 dry-run）
mail-use email mark 123456 --read --account-id my_account_id --folder INBOX --dry-run --json
mail-use email mark 123456 --read --account-id my_account_id --folder INBOX --confirm --json

# 按发件人/主题批量操作（无需先查 UID）
mail-use email mark --from "support@npmjs.com" --read --confirm --account-id my_account_id --json
mail-use email delete --from "newsletter" --account-id my_account_id --json   # 不带 --confirm 是 dry-run 预览
mail-use email delete --subject "[ad]" --account-id my_account_id --confirm --json

# 连接测试
mail-use account test-connection --json
```

### 信发出去了，等对方回

mail-use 管发和查，对方回没回，它不会来告诉 agent。[式神](https://github.com/leeguooooo/shikigami/blob/main/README.zh-CN.md)在它上面补了这一步：用 `shikigami mail send -- … --confirm` 发信，或者用 `shikigami mail watch` 盯一封已有的邮件，回信一到就叫醒原来的 Claude Code 或 Codex 会话，带着上下文接着做。它每分钟看一次收件箱，不标记、不移动、不删除邮件。

## `*-use` 家族

一组小而互相独立的 CLI，各自把 agent 的手伸到一个真实的东西上。装法都一样：
`curl … install.sh | sh` 装命令，`npx skills add leeguooooo/<name>` 教会 agent，输出都是 JSON。

| 仓库 | 给 agent 的能力 |
|---|---|
| [chrome-use](https://github.com/leeguooooo/chrome-use) | 一个真浏览器：带登录态操作、填表、抓数据、截图 |
| [mail-use](https://github.com/leeguooooo/mail-use) | 邮箱：读、搜、发、清理，Gmail / QQ / 163 / 任意 IMAP |
| [iphone-use](https://github.com/leeguooooo/iphone-use) | 一台真 iPhone：点按、输入、截屏、导出手机上的数据 |
| [wechat-use](https://github.com/leeguooooo/wechat-use) | macOS 微信：发消息、查联系人和聊天记录 |
| [discord-use](https://github.com/leeguooooo/discord-use) | Discord：消息、频道、论坛、webhook（纯 REST，Rust） |
| [cookie-use](https://github.com/leeguooooo/cookie-use) | 同一站点的多个登录态：抓取、切换、注入 |
| [profile-use](https://github.com/leeguooooo/profile-use) | 本地个人资料：安全地填注册 / KYC / 结账表单 |
| [bitwarden-use](https://github.com/leeguooooo/bitwarden-use) | Bitwarden / Vaultwarden：无头 passkey（FIDO2）登录 |
| [chatgpt-use](https://github.com/leeguooooo/chatgpt-use) | 把 ChatGPT 订阅当成编码 agent 的后端，不用 API key |
| [computer-use](https://github.com/leeguooooo/computer-use) | macOS 桌面本身 |
| [pixcake-use](https://github.com/leeguooooo/pixcake-use) | 只读探查 PixCake：快照 / diff / SQLite 检查 |


## 常驻 daemon（CLI 调用快 5-30 倍）

不开 daemon 时，每次调用都要花 1-3 秒在 TCP+TLS+IMAP LOGIN 上。开了之后调用复用连接池，
后台还会同步到本地 SQLite，`email list` 通常压根不碰 IMAP。

`curl … install.sh | sh` 在已经配好账号时会自动装（设 `MAIL_USE_NO_DAEMON=1` 可跳过）。
其他情况手动装：

```bash
mail-use daemon install      # 开机自启（macOS launchd / Linux systemd-user）
mail-use daemon status --json
mail-use daemon reload       # 改完 auth.json 后丢弃连接池
```

实测环境：Gmail 收件箱，M2 MacBook，家用宽带。

| 操作 | 无 daemon | daemon（`--live`） | daemon（走缓存） |
|---|---|---|---|
| 单次 `email list` | 5.0s | 1.0s | 0.17s |
| `email folders` | 5.0s | 0.85s | n/a |
| 连续 5 次 `email list` | 25s | 5.3s | **0.83s** |
| 并发 3 次 `email show` | ~15s | 2.7s | **0.88s** |

### 资源占用（一台机器上跑很多 agent session）

daemon 是**每个用户一个进程**，所有 agent session 通过 Unix socket 共用它，所以
session 变多不会让 IMAP 连接变多。macOS 上连着 3 个账号时的实测空闲值：

| | |
|---|---|
| 空闲 CPU | 约 0.15% |
| 空闲 RSS | 3-15 MB |
| 连接数 | 每账号最多 3 条（`MAILBOX_POOL_MAX`），空闲 10 分钟后回收到 1 条 |
| 12 个并发调用 | 1.6 秒跑完，连接池每账号仍只用 1 条 |

默认值不合适时可以调：

| 环境变量 | 默认 | 作用 |
|---|---|---|
| `MAILBOX_POOL_MAX` | `3` | 每账号并发 IMAP 连接上限 |
| `MAILBOX_POOL_IDLE_MS` | `600000` | 空闲多久回收连接（`0` 关闭回收） |
| `MAILBOX_POOL_KEEP_WARM` | `1` | 回收时每账号保留几条热连接 |
| `MAILBOX_NO_DAEMON` | 未设置 | 设为 `1` 让 CLI 完全跳过 daemon |
| `MAILBOX_UPDATE_CHECK_HOURS` | `24` | daemon 的被动版本检查（`0` 同时关闭 CLI 每天的新版提示） |
| `MAIL_USE_NO_UPDATE_CHECK` / `USE_NO_UPDATE_CHECK` / `USE_NO_AUTOUPDATE` | 未设置 | 设任意值关闭 CLI 每天的新版提示 |

## AI 集成说明

邮件分类和取舍由调用 mail-use 的 AI 判断。`mail-use cleanup --limit 50 --json`
返回邮件信息、正文预览和 gid，`--offset` 翻页，`email show <gid...>` 读取完整内容。
AI 选定具体 gid 后，用 `email move`、`mark`、`flag` 或 `delete` 执行。
`cleanup` 和 `inbox` 只提供资料，不按关键词分类或决定操作；旧的按类别清理调用会返回错误。

- `docs/AI_SKILL_MAIL_USE.md`

## OpenClaw 集成

本仓库包含 OpenClaw 技能：`skills/mail-use/SKILL.md`。

OpenClaw 默认加载以下目录的技能：
- `<workspace>/skills`
- `~/.openclaw/skills`

快速链接脚本（将仓库 skill 软链到 `~/.openclaw/skills`）：

```bash
./scripts/link_openclaw_skill.sh
```

如需覆盖已有链接：

```bash
./scripts/link_openclaw_skill.sh --force
```

如需直接引用本仓库的技能目录，可在 `~/.openclaw/openclaw.json`
中添加 `skills.load.extraDirs`：

```json
{
  "skills": {
    "load": {
      "extraDirs": [
        "/path/to/mcp-email-service/skills"
      ]
    }
  }
}
```

OpenClaw 负责渠道投递与定时调度；mail-use 只输出结构化 JSON 与可选摘要文本。

验证 OpenClaw 是否加载成功：

```bash
openclaw skills list --eligible
openclaw skills check
```

## 作者

**郭立（Guo Li / leeguoo）** 开发 —— [leeguoo.com](https://leeguoo.com/about) · [GitHub](https://github.com/leeguooooo) · [X](https://x.com/leeguooooo) · 更多工具见 [*-use 家族](https://github.com/leeguooooo/plugins)。 <!-- profile-use: allow; existing public author attribution -->
