# PerceptLeap

PerceptLeap 是一个基于 NocoBase 的个人知识库工作台，支持分层笔记、标签页、块编辑、文档分享、全文搜索和版本历史。

| 目录 | 内容 |
| --- | --- |
| [nocobase-workspace](nocobase-workspace/) | React、Vite 和 BlockNote 前端 |
| [nocobase-plugin-notes-workspace](nocobase-plugin-notes-workspace/) | NocoBase CE 2.2.2 插件、数据架构、访问控制和管理端 |

## 构建和本地测试

使用 Node.js 22 和 npm。

```sh
npm --prefix nocobase-workspace ci
npm --prefix nocobase-workspace run build
npm --prefix nocobase-plugin-notes-workspace run build
node --test nocobase-plugin-notes-workspace/tests/*.test.cjs nocobase-plugin-notes-workspace/tests/*.test.mjs
```

浏览器测试拦截请求并生成测试用数据，适合在没有 NocoBase 实例的环境运行。

```sh
cd nocobase-workspace
npx playwright install chromium
npm run test:e2e
```

## 连接空白实例

在独立的 NocoBase CE 2.2.2 实例安装构建后的插件。前端从站点同源的 `/api/` 访问 NocoBase，静态页面部署在 `/workspace/`。详情见[安装说明](docs/installation.md)。

## 许可

PerceptLeap 自有前端和后端插件以 [AGPL-3.0-or-later](LICENSE) 发布。第三方依赖使用各自的许可，见[第三方许可说明](docs/third-party-licenses.md)。
