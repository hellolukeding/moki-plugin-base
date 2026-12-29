# 参与贡献（Contributing）

欢迎向 `moki-plugin-base` 提交 Issue 和 Pull Request，一起完善 Moki 插件生态的基础模板与开发规范文档！

## 提交前检查

在发起 PR 前，请确保本地运行以下命令全部通过：

```bash
npm ci
npm test        # TypeScript 类型检查 + Vitest 前端单测 + Go 后端单测
npm run package # 单文件 UI 构建 + 跨平台 Go 编译 + zip 打包 + 双重静态校验
```

## 规范要求

1. **遵循 Manifest v3 与沙箱安全红线**：详见 [docs/02-manifest-and-packaging-spec.md](./docs/02-manifest-and-packaging-spec.md) 与 [docs/07-security-sandbox-and-checklist.md](./docs/07-security-sandbox-and-checklist.md)。
2. **禁止提交私密或本地产物**：严禁提交真实 API Key、Token、内网地址、`dist/` 产物、`.DS_Store` 或构建缓存。
3. **保持双主题与无障碍支持**：新增 UI 组件须同时验证浅色/深色主题，敏感输入区标注 `data-sensitive="true"`。
4. **文档同步**：修改桥接接口、Manifest 字段或校验逻辑时，请同步更新 `docs/` 下的对应章节。

## 许可协议

向本仓库提交的代码和文档均默认采用根目录 [LICENSE](./LICENSE)（MIT License）发布。
