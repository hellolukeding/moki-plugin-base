# 02. Manifest v3 清单、图标资产与打包规范

本文档定义 **Moki 插件包** 的归档目录结构、`plugin.json` 全量字段规范、图标资产与 SVG 安全规则、Skill / MCP / UI 声明规则。所有规则在 **Moki Runtime Host**、**Moki 企业中心** 与独立 CLI（[`scripts/moki-plugin.mjs`](../scripts/moki-plugin.mjs)）三端 100% 一致执行。

---

## 1. `format_version` 版本矩阵与兼容性

`plugin.json` 采用严格的未知字段拒绝策略（`deny_unknown_fields`）：

| `format_version` | 最低 `min_host_version` | 能力要求 | 顶层扩展字段 | 推荐用途 |
| --- | --- | --- | --- | --- |
| `1` | 常规 `>= 0.28.0` | `skills` / `mcp` 至少一项非空；禁止 `ui` | 无 | 存量纯 Skill / MCP 插件 |
| `2` | `>= 0.33.0` | **必须**声明 `ui` | `ui` | 需兼容 `0.33.x–0.37.x` 旧客户端的含 UI 插件 |
| `3`（推荐） | `>= 0.38.0` | `skills` / `mcp` / `ui` 至少一项非空（`ui` 可选） | `ui`、`icon`、`category`、`tags`、`release_notes`、`author`、`homepage` | **所有面向 `0.38.0+` 的新插件与升级版** |

> **向后兼容**：存量 v1 / v2 包继续被完全支持；v2 包若未在顶层声明图标，企业中心与 Runtime 会自动从 `ui.entries` 中提取首个合法的 `.svg` / `.png` / `.webp` 图标（优先 `kind: "app"`）作为默认插件图标。

---

## 2. 归档格式与包目录白名单

### 2.1 支持格式
- `.zip`（`application/zip`）
- `.tar.gz` / `.tgz`（`application/gzip`）

### 2.2 归档根目录结构

归档根目录**必须直接包含 `plugin.json`**，严禁外包一层父目录（如 `my-plugin/plugin.json` 会被拒收）。顶层仅允许以下白名单项，未使用目录可省略：

```text
plugin.json                                  # 必填：插件清单（<= 1 MiB）
skills/
  └── <skill-name>/
        ├── SKILL.md                         # 每个声明的 skill 必填（<= 1 MiB）
        ├── references/                      # 可选：按需读取参考文档
        ├── assets/                          # 可选：模板与素材
        └── scripts/                         # 可选：辅助脚本
mcp/
  └── <server-name>/
        ├── server.json                      # 可选：通用 MCP 描述符
        └── server.<os>-<arch>.json          # 可选：平台专用描述符（优先于 server.json）
runtimes/
  └── <os>-<arch>/                           # 各声明平台的静态可执行文件与依赖
resources/
  ├── icon.svg                               # 推荐：插件图标（.svg / .png / .webp，<= 256 KiB）
  ├── workbench-app.html                     # 可选：包内单文件 HTML（< 2 MiB）
  └── ...                                    # 其他只读说明/静态素材
licenses/                                    # 可选：开源许可与第三方依赖声明
```

### 2.3 归档安全与体量上限

| 规则 | 限制 |
| --- | --- |
| 禁止非白名单顶层文件 | 源码仓库的 `README.md`、`package.json`、`src/`、`scripts/`、`tests/`、`node_modules/`、`.git/`、`.DS_Store` 禁止入包 |
| 禁止未声明能力目录 | `skills/` 与 `mcp/` 下不得存在未在 `plugin.json` 中声明的子目录 |
| 路径规范 | 统一使用 `/`；禁止绝对路径、`.`/`..` 穿越、`\`、重复路径、仅大小写不同冲突、控制字符、Windows 保留名（`CON`/`PRN`/`AUX`/`NUL`/`COM1-9`/`LPT1-9`） |
| 禁止特殊文件 | 禁止符号链接（symlink）、硬链接及设备文件 |
| 上传包体上限 | `2 GiB` |
| 解压后总字节 / 条目上限 | `8 GiB` / `100,000` 条目；单文件上限 `2 GiB` |
| 描述符 / 图标 / HTML 上限 | 描述符（`plugin.json` / `SKILL.md` / `server*.json`）`<= 1 MiB`；图标 `<= 256 KiB`；单页 HTML `< 2 MiB` |

---

## 3. `plugin.json` 全量字段规范

### 3.1 必填字段（v1 / v2 / v3 通用）

| 字段 | 类型 | 校验规则 |
| --- | --- | --- |
| `format_version` | `1 \| 2 \| 3` | 新插件统一填 `3` |
| `name` | `string` | 唯一稳定编码：`^[a-z0-9]+(?:-[a-z0-9]+)*$`，最长 64 字节（不可随 `display_name` 变更） |
| `display_name` | `string` | 展示名，非空单行文本，最长 128 字符 |
| `description` | `string` | 插件简介，支持多行文本，最长 4096 字符 |
| `version` | `string` | 严格 3 段非负整数 SemVer：`^(0\|[1-9][0-9]*)\.(0\|[1-9][0-9]*)\.(0\|[1-9][0-9]*)$`（禁止 `v` 前缀和 `-alpha` 等后缀） |
| `platforms` | `Platform[]` | 1–6 项不重复数组；每项 `{ "os": "macos" \| "windows" \| "linux", "arch": "x64" \| "arm64" }` |
| `min_host_version` | `string` | 3 段 SemVer；v3 须 `>= 0.38.0`，v2 须 `>= 0.33.0` |
| `skills` | `string[]` | 最多 256 项唯一 Skill 名，命名规则同 `name` |
| `mcp` | `string[]` | 最多 256 项唯一 MCP 服务名，正则 `^[a-z][a-z0-9._-]{0,63}$` |
| `configuration` | `ConfigItem[]` | 最多 128 项（**含右侧工作台的插件强烈建议保持 `[]`**，把设置收敛到工作台面板）。每项含 `name`、`label`（<= 128）、`required`（bool）、`secret`（bool） |
| `external_software` | `SoftwareItem[]` | 最多 128 项（无则 `[]`）。每项必填 `name`、`display_name`（<= 128）、`instructions`（<= 4096）；可选 `download_url`（`http`/`https`，<= 2048）与 `platforms`（须为顶层 `platforms` 子集） |

### 3.2 Manifest v3 新增可选字段

| 字段 | 类型 | 校验规则 |
| --- | --- | --- |
| `icon` | `string` | 指向包内 `resources/` 下的 `.svg` / `.png` / `.webp` 文件，最长 1024 字节，且文件必须存在并通过安全校验 |
| `category` | `string` | 8 选 1 标准分类枚举（缺省回退 `other`），见下表 |
| `tags` | `string[]` | 最多 6 项，单标签非空单行 `<= 32` 字符，首尾无空白，不区分大小写去重 |
| `release_notes` | `string` | 当前版本更新说明，最长 4096 字符（支持换行与 Markdown 列表） |
| `author` | `string` | 作者或团队名称，非空单行 `<= 128` 字符 |
| `homepage` | `string` | 项目主页或文档 URL，仅允许无凭据的 `http://` 或 `https://`，最长 2048 字符 |
| `ui` | `{ entries: UiEntry[] }` | UI 入口声明；若提供，`entries` 须为 1–128 项非空数组 |

### 3.3 `category` 标准分类枚举

| 枚举值 | 中文分类名 | 适用插件方向 |
| --- | --- | --- |
| `productivity` | 效率办公 | 文档、表格、报价、知识库、日程 |
| `development` | 研发工具 | 代码审查、CI/CD、数据库、脚手架与模板 |
| `data` | 数据分析 | BI 图表、SQL 查询、指标分析与可视化 |
| `design` | 设计创意 | CAD 识图、3D 预览、海报/IP 视觉设计 |
| `marketing` | 营销增长 | SEO/VOC 洞察、选品、社媒运营、广告分析 |
| `operations` | 运维运营 | 客服工单、履约风控、巡检监控 |
| `communication` | 沟通协作 | IM 渠道（WhatsApp/飞书）、邮件、会议纪要 |
| `other` | 其他（默认） | 通用或未归类能力 |

---

## 4. 图标资产与 SVG 安全规范

### 4.1 资产要求
- **路径**：位于包内 `resources/` 下（如 `resources/icon.svg`、`resources/icon.webp`、`resources/icon.png`）。
- **格式与校验**：
  - `.svg`（`image/svg+xml`）：推荐矢量格式；
  - `.png`（`image/png`）：校验 8 字节 PNG 魔数；建议 `128×128` ~ `512×512` 正方形；
  - `.webp`（`image/webp`）：校验 RIFF/WEBP 头；建议 `128×128` ~ `512×512` 正方形。
- **单文件上限**：非空且 **`<= 256 KiB`（262,144 字节）**。
- **双主题适配建议**：采用 `1:1` 方形构图并留 ~10% 内边距；若图标使用透明底，请确保图形在浅色 `#ffffff` 与深色 `#1b1d22` 背景上均有清晰对比度。

### 4.2 SVG 静态安全 5 大红线（全端强制拦截）

凡触发以下任一条款即返回 `ICON_SVG_UNSAFE` 或 `ICON_FORMAT_INVALID`：

1. 必须为合法 UTF-8、无空字节，且具备 `<svg>...</svg>` 根元素。
2. **禁止 DTD 与实体声明**：`<!DOCTYPE`、`<!ENTITY`、`<!ELEMENT`、`<!ATTLIST`（解码 XML 实体后复检）。
3. **禁止脚本、嵌入与动画标签**：`<script>`、`<foreignObject>`、`<iframe>`、`<object>`、`<embed>`、`<applet>`、`<base>`、`<meta>`、`<link>`、`<audio>`、`<video>`、`<canvas>`、`<form>`、`<input>`、`<button>`、`<textarea>`、`<select>`、`<animate>`、`<animateTransform>`、`<animateMotion>`、`<set>`。
4. **禁止内联事件属性**：任意 `on*=`（如 `onload=`、`onclick=`）。
5. **禁止外部引用与危险协议**：禁止 `javascript:`、`vbscript:`、`data:`、`@import`、`expression(...)`；所有 `href` / `xlink:href` / `src` / `url(...)` **仅允许内部锚点 `#id`**（如 `fill="url(#grad)"`）。

### 4.3 图标生效优先级

在 Moki 桌面端（插件市场、已安装列表、「打开应用」启动器、右侧工作台标签栏）中，图标按以下优先级生效：

1. 组织级覆写图标（消费平台共享插件时由组织管理员覆写）；
2. 插件主记录覆写图标（由管理员在企业中心后台上传）；
3. 插件包内图标（v3 `plugin.json#/icon`；工作台标签优先 `ui.entries[].icon`，未填时回退至顶层 `icon`）；
4. 首字母配色圆角占位图标（降级兜底）。

---

## 5. `skills` / `mcp` / `ui.entries` 声明细则

### 5.1 Skill（`skills/<skill-name>/SKILL.md`）

文件必须以合法 YAML Frontmatter 开头：

```markdown
---
name: my-plugin-skill
description: 当用户需要执行某业务任务时触发，说明输入核对、工具调用顺序与结果交付标准。
---

# 操作指引
...
```

- `name` 必须与目录名及 `plugin.json#/skills` 严格一致；
- `description` 必填、非空、最长 `1024` 字符（支持单行与 YAML `|` / `>` 多行块）。

### 5.2 MCP 服务描述符（`mcp/<server-name>/server*.json`）

顶层仅允许唯一键 `mcpServers`，其内部仅允许一个与 `<server-name>` 同名的服务对象。每个声明在 `platforms` 中的目标平台都必须命中 `server.<os>-<arch>.json`（优先）或通用 `server.json`，且包内存在的所有描述符都必须合法。

#### 形态 A：本地 stdio 服务（推荐，支持离线跨平台）

```json
{
  "mcpServers": {
    "my-server": {
      "command": "${plugin_root}/runtimes/macos-arm64/my-server-mcp",
      "args": [],
      "cwd": "${plugin_root}/mcp/my-server",
      "env": {
        "MY_MODE": "${config.mode}"
      },
      "timeout_secs": 60
    }
  }
}
```

- `command` 必须指向 `${plugin_root}/...` 下实际存在的文件（macOS / Linux 须具可执行权限 `mode & 0o111 != 0`）或已声明的 `${software.<name>}`；
- `cwd`（可选）必须指向 `${plugin_root}/...` 下实际存在的目录。

#### 形态 B：远程 HTTP / SSE 服务

```json
{
  "mcpServers": {
    "my-remote-server": {
      "url": "https://mcp.example.com/v1/mcp",
      "headers": {
        "Authorization": "Bearer ${config.api_token}"
      },
      "timeout_secs": 30
    }
  }
}
```

- `url` 必须使用 `https://`，仅 loopback（`127.0.0.1` / `localhost` / `[::1]`）允许 `http://`。

#### 模板占位符白名单

| 占位符 | 允许出现的位置 | 说明 |
| --- | --- | --- |
| `${plugin_root}` | `command`、`args`、`cwd`、`env` | 当前生效包根目录（只读） |
| `${config.<name>}` | `env`、`headers` | 引用 `plugin.json#/configuration` 中已声明的参数 |
| `${software.<name>}` | `command`、`args`、`env` | 引用 `plugin.json#/external_software` 中已声明的软件路径 |

> 禁止在 `env` 中覆盖 `EZ_ASSISTANT_PLUGIN_ROOT`、`EZ_ASSISTANT_PLUGIN_CONFIG_DIR`、`EZ_ASSISTANT_PLUGIN_DATA_DIR`。

### 5.3 UI 界面入口（`ui.entries[]`）

| 字段 | 类型 | 说明与限制 |
| --- | --- | --- |
| `id` | `string` | 必填，入口唯一 ID：`^[A-Za-z0-9._-]{1,64}$` |
| `title` | `string` | 必填，展示标题（用于应用启动器、工作台标签与卡片标题） |
| `kind` | `"card" \| "app"` | 必填；`card` 为消息流内交互卡片，`app` 为右侧资源工作台 |
| `icon` | `string` | 可选，指向 `resources/` 下的图标文件；省略时在工作台标签自动回退顶层 `plugin.json#/icon` |
| `resource` | `PackageResource \| McpResource` | 必填；`{ "type": "package", "path": "resources/.../*.html" }`（`< 2 MiB`）或 `{ "type": "mcp", "server": "<mcp-name>", "uri": "ui://..." }` |
| `input_schema` | `JSONSchema` | 必填，合法 JSON Schema Draft 2020-12，`<= 128 KiB`，禁止外部 `$ref` |
| `capabilities` | `string[]` | 可选，最多 6 项，白名单：`call-tool`、`open-app`、`post-message`、`set-composer-draft`、`send-message`、`save-snapshot` |
| `snapshot_schema` | `string` | **`kind: "card"` 必填**，`kind: "app"` **禁止填写**；卡片快照格式版本号 |
| `readable_snapshot_schemas` | `string[]` | 仅 `kind: "card"` 可选；声明向下兼容可读的旧版快照 schema 列表 |
| `csp` | `object` | 可选；含 `connectDomains`、`resourceDomains`、`frameDomains`、`baseUriDomains`（每项最多 32 个合法 Origin，禁止通配符 `*` 与路径） |

> **关于 `send-message` 兼容提示**：若需兼容尚未升级到枚举含 `send-message` 的旧版插件中心或旧客户端，在 `capabilities` 中声明 `"set-composer-draft"` 即可——Moki 新版宿主见到 `"set-composer-draft"` 会自动放行并下发 `sendMessage` / `message` 一键直发能力；旧版宿主则自动降级为填充输入框草稿。
