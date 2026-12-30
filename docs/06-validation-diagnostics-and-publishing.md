# 06. 静态校验、诊断码大全与企业中心 CI/CD 发布

Moki 提供 **模板工程级静态校验（Python）** 与 **三端一致官方独立 CLI（Node.js 零依赖）** 双层质量门禁，并支持基于受限 Publish Token（`mpt_...`）的多组织企业中心自动化 CI/CD 发布。

---

## 1. 双层本地校验体系

### 1.1 模板工程校验（`scripts/validate_plugin.py`）
面向 React + Go 单文件模板源码与构建产物，运行 `npm run validate`（或随 `npm run package` 自动执行）：
- 核对 `plugin/plugin.json`、`package.json`、`server/internal/config/config.go` 与打包后 HTML 中的四方版本号完全一致；
- 扫描 `src/` 生产源码，阻断 `window.alert/confirm/prompt`、`eval`、`new Function`、`document.write`、`dangerouslySetInnerHTML`、`.innerHTML =`、`localStorage`、`sessionStorage`；
- 核验 `plugin/resources/*.html` 体积严格 `< 2 MiB`、无非内联相对路径资源、包含双主题变量与 `host-context-changed` 监听，并用 `node --check` 逐段检查内联 `<script>` 语法合法性；
- 核验 `workbench-app.html` 与 `chart-card.html` 必备桥接与 `data-sensitive` 隔离特征。

### 1.2 官方三端一致静态校验与发布 CLI（`scripts/moki-plugin.mjs`）
零第三方依赖的单文件 ESM 脚本（要求 Node.js `>= 20`），校验逻辑与 **Moki 企业中心** 及 **Moki Runtime Host** 100% 同步，可直接复制到任意独立插件仓库运行。

```bash
# 1. 本地全量静态校验（无需联网，支持 .zip / .tar.gz / .tgz）
node scripts/moki-plugin.mjs validate ./dist/moki-plugin-base-0.4.0.zip
# 或以 JSON 结构化输出（便于 CI 解析）
node scripts/moki-plugin.mjs validate ./dist/moki-plugin-base-0.4.0.zip --json

# 2. 上传为草稿（draft，默认安全模式）
export MOKI_PLUGIN_TOKEN="mpt_xxxxxxxxxxxxxxxx"
node scripts/moki-plugin.mjs publish ./dist/moki-plugin-base-0.4.0.zip \
  --center https://center.example.com \
  --scope system

# 3. 上传并立即发布为正式版（要求该 Token 显式勾选 allow_publish=true）
node scripts/moki-plugin.mjs publish ./dist/moki-plugin-base-0.4.0.zip \
  --center https://center.example.com \
  --scope organization \
  --publish

# 4. 查询已上传版本的当前状态
node scripts/moki-plugin.mjs status \
  --center https://center.example.com \
  --scope system \
  --name moki-plugin-base \
  --version 0.4.0
```

#### CLI 常用参数与环境变量

| 参数 / 环境变量 | 说明 |
| --- | --- |
| `--center <url>` / `MOKI_CENTER_URL` | 企业中心服务地址（`http://` 或 `https://`） |
| `--scope <system\|organization>` | `system` 为平台共享插件库，`organization` 为当前组织插件库 |
| `--token <mpt_...>` / `MOKI_PLUGIN_TOKEN` | 后台签发的受限发布凭据（**强烈建议通过环境变量注入**，避免进入 Shell 历史） |
| `--publish` | 上传校验通过后直接推进为 `published` 正式态（默认停留在 `draft` 草稿态） |
| `--skip-validate` | 跳过本地预检直接交由企业中心服务端校验 |
| `--json` | 输出机器可读 JSON 结果 |

---

## 2. 结构化校验诊断码大全（`diagnostics[]`）

本地 CLI 校验失败或企业中心上传拒收（HTTP `400 PACKAGE_INVALID` / `413 PACKAGE_TOO_LARGE`）时，返回最多 20 条字段级结构化诊断 `{ code, path?, message, hint? }`：

### 2.1 归档结构类
| 诊断码 | 原因说明 | 排查建议 |
| --- | --- | --- |
| `ARCHIVE_MAGIC_INVALID` | 文件魔数不匹配 `.zip` / `.tar.gz` | 确认打包命令与文件扩展名一致 |
| `ARCHIVE_CORRUPT` | 压缩包损坏或截断 | 重新打包并核对 SHA-256 |
| `ARCHIVE_TOO_LARGE` | 压缩包 `> 2 GiB`、单文件 `> 2 GiB` 或解压总计 `> 8 GiB` | 移除无用调试符号、缓存或模型权重 |
| `ARCHIVE_TOO_MANY_ENTRIES` | 归档条目超过 `100,000` | 清理 `node_modules` 或使用单文件静态编译 |
| `ARCHIVE_ENTRY_PATH_INVALID` / `ARCHIVE_ENTRY_INVALID` | 根层出现非白名单目录、路径穿越或非常规文件 | 确保压缩包根直接是 `plugin.json`，删除 `README.md`/`scripts/`/`.DS_Store` |
| `ARCHIVE_ENTRY_DUPLICATE` / `ARCHIVE_CASE_CONFLICT` | 包内出现重复路径或仅大小写不同的文件冲突 | 检查 staging 目录并去重 |
| `ARCHIVE_SYMLINK_INVALID` | 包含软链接或硬链接 | 使用实体文件复制打包（勿保留 symlink） |
| `ARCHIVE_WINDOWS_NAME_INVALID` | 包含 `CON`/`PRN`/`AUX`/`NUL`/`COM1-9`/`LPT1-9` 或非法结尾字符 | 重命名冲突文件 |
| `ARCHIVE_UNDECLARED_ENTRY` | `skills/` 或 `mcp/` 下存在未在 `plugin.json` 声明的子目录 | 补全清单声明或从包中剔除多余目录 |

### 2.2 清单字段类
| 诊断码 | 原因说明 | 排查建议 |
| --- | --- | --- |
| `MANIFEST_MISSING` | 归档根缺少 `plugin.json` | 确认未外包一层父目录 |
| `MANIFEST_TOO_LARGE` | `plugin.json` 超过 `1 MiB` | 精简描述或将长文档迁入 `resources/` |
| `MANIFEST_JSON_INVALID` | 非合法 UTF-8 JSON 对象（含注释、尾逗号等） | 用 `jq` 或 JSON 校验器格式化 |
| `MANIFEST_FORMAT_UNSUPPORTED` | `format_version` 不在 `1 / 2 / 3` 范围 | 新插件统一设为 `3` |
| `MANIFEST_FIELD_MISSING` | 缺少必填顶层或子字段 | 对照 [02-manifest-and-packaging-spec.md](./02-manifest-and-packaging-spec.md) 补全 |
| `MANIFEST_FIELD_UNKNOWN` | 包含未知字段，或在 v1/v2 中使用了仅 v3 支持的字段 | 移除拼写错误字段，或升级 `format_version: 3` |
| `MANIFEST_FIELD_INVALID` | 字段类型、正则、枚举或长度越界 | 检查 `name`、`category`、`tags`（<= 6）、`homepage` 等约束 |
| `MANIFEST_VERSION_INVALID` | `version` 或 `min_host_version` 不是 3 段数字 SemVer | 使用 `x.y.z`（禁止 `v` 前缀或 `-beta`） |
| `MANIFEST_MIN_HOST_TOO_LOW` | `min_host_version` 低于格式版本要求（v3 `< 0.38.0` / v2 `< 0.33.0`） | 调高 `min_host_version` |
| `MANIFEST_EMPTY_CAPABILITIES` | `skills`、`mcp`、`ui` 全部为空（或 v2 缺少 `ui`） | 至少声明一项有效能力 |

### 2.3 图标资产类
| 诊断码 | 原因说明 | 排查建议 |
| --- | --- | --- |
| `ICON_FILE_MISSING` | `plugin.json#/icon` 指向的文件在包内不存在 | 检查 `resources/` 路径拼写与打包复制脚本 |
| `ICON_TOO_LARGE` | 图标文件超过 `256 KiB` | 压缩 PNG/WebP（建议 512×512 以下）或精简 SVG |
| `ICON_FORMAT_INVALID` | 扩展名非 `.svg/.png/.webp`，或 PNG/WebP 文件头无效、SVG 缺少 `<svg>` | 核对真实编码格式，勿将 JPEG 强改后缀 |
| `ICON_SVG_UNSAFE` | SVG 包含 `<script>`、`foreignObject`、`on*=` 事件、`DOCTYPE`、动画标签或外部 `href`/`url()` | 使用静态纯矢量 SVG，移除脚本/动画与外部引用 |

### 2.4 能力入口类（Skill / MCP / UI）
| 诊断码 | 原因说明 | 排查建议 |
| --- | --- | --- |
| `SKILL_FILE_MISSING` | 声明的 skill 缺少 `skills/<name>/SKILL.md` | 检查目录名大小写与打包脚本 |
| `SKILL_FRONTMATTER_INVALID` | `SKILL.md` 缺少 YAML Frontmatter、`name` 不匹配或 `description` 缺失/超长 | 核对 `---` 头部 `name` 与 `description` |
| `MCP_CONFIG_MISSING` / `MCP_CONFIG_INVALID` | 声明平台未命中 `server*.json` 或 JSON 结构不符合唯一 `mcpServers.<name>` | 为每个平台提供 `server.<os>-<arch>.json` 或合法通用 `server.json` |
| `MCP_BINARY_MISSING` / `MCP_BINARY_NOT_EXECUTABLE` | 本地 stdio `command` 指向文件不存在，或 macOS/Linux 缺少 `+x` 权限 | 检查交叉编译输出路径并执行 `chmod +x` |
| `MCP_PLACEHOLDER_INVALID` | 使用了未声明的 `${config.*}` / `${software.*}` 或覆写了保留环境变量 | 在 `plugin.json` 中先声明对应参数/外部软件 |
| `UI_RESOURCE_MISSING` / `UI_RESOURCE_INVALID` | `resources/*.html` 缺失、超 `2 MiB` 或 `ui://` 资源声明无效 | 先构建单文件 UI 并控制单页体积 `< 2 MiB` |
| `UI_SCHEMA_INVALID` / `UI_CAPABILITY_INVALID` / `UI_CSP_INVALID` | `input_schema` 非法、`capabilities` 含未知项/超 6 项、或 `csp` 含通配符/非法 Origin | 对照清单规范修正 Schema、能力名与完整 Origin |

### 2.5 Moki 插件规范体检规则（`moki-plugin-vetter` `MKI-001`–`MKI-005`）

除上述打包/上架阻断类诊断外，`moki-plugin-vetter` 安全体检插件还对插件包执行 Moki 工程最佳实践检查（`v0.39.0` 新增 `MKI-005`）：

| 规则码 | 级别 | 检查内容与整改建议 |
| --- | --- | --- |
| `MKI-001` | 建议 | 含右侧工作台（`kind: "app"`）的插件应保持 `plugin.json#/configuration` 为 `[]`，避免在宿主平铺表单堆叠参数 |
| `MKI-002` | 建议 | 插件 HTML 须内置双套明暗主题（`[data-theme="light"]` / `[data-theme="dark"]`）并监听 `ui/notifications/host-context-changed` |
| `MKI-003` | 建议 | 插件 HTML 敏感凭据输入域与徽章须标注 `data-sensitive="true"` 硬隔离 |
| `MKI-004` | 建议 | 含交互工作台的插件须遵循握手后才发请求的时序，并提供 `ui/update-model-context` 与 `workbenchActions` |
| `MKI-005`（`0.39.0+`） | 建议 | 含凭据/工作台设置的插件应补齐无头凭据协商（`capabilities.experimental["ez-assistant"].setup`、`_meta["ez-assistant/setup"]` 的 `config_tool`/`status_tool`/`secret_fields`/`secret_ref_fields`/`hot_tools`）与结构化 `auth_required` 错误契约 |

---

## 3. 版本生命周期与多组织分发治理

### 3.1 不可变三态生命周期

```text
上传包 ──► draft（草稿：仅管理员可见，同版本号允许重新上传覆盖）
             │
             ├── [Preflight 预检：提示删减支持平台、影响智能体列表]
             ▼
         published（正式版：对市场与客户端生效，同版本号永久不可覆盖）
             │
             ▼
         yanked（已撤回：市场不再提供新装/升级，已安装用户不受强删，可按需重新发布）
```

### 3.2 两层目录与轻运营覆写
- **平台共享插件库（`system`）**：系统管理员上传并控制分发策略：`disabled`（仅平台内部测试）、`all`（全组织默认开放，自动跳过存在同名私有插件的组织）、`selected`（指定组织白名单）。
- **组织插件管理（`organization`）**：
  - 消费平台共享插件时，支持开关启用、锁定版本（`pinned_version`），以及不改动源码包的**轻运营覆写**（展示名、简介、分类、标签、推荐/排序、组织专属图标）；
  - 也可维护仅本组织可见的私有插件（编码不可与已授权的平台共享插件冲突）。

---

## 4. GitHub Actions 自动校验与发布示例

在外部插件仓库中结合 `scripts/moki-plugin.mjs` 实现打 Tag 自动发布草稿：

```yaml
name: Release Plugin to Moki Center

on:
  push:
    tags:
      - "v*.*.*"

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22"
          cache: "npm"
      - uses: actions/setup-go@v5
        with:
          go-version: "1.24"
          cache: false
      - run: npm ci
      - run: npm run package
      - name: Upload draft to Moki Enterprise Center
        env:
          MOKI_CENTER_URL: ${{ secrets.MOKI_CENTER_URL }}
          MOKI_PLUGIN_TOKEN: ${{ secrets.MOKI_PLUGIN_TOKEN }}
        run: |
          ZIP_FILE="$(ls dist/*.zip | head -n 1)"
          node scripts/moki-plugin.mjs publish "$ZIP_FILE" \
            --center "$MOKI_CENTER_URL" \
            --scope system
```

> **Publish Token 安全建议**：
> - 为 CI 专用 Token 绑定插件白名单（`allowed_plugins`）并设置到期时间；
> - 常规自动流水线保持默认 `draft` 模式，由管理员在后台审阅 Preflight 后手动点击发布；仅在受保护发布分支按需开启 `--publish`。
