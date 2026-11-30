# @local/plugin-notes-workspace

PerceptLeap 的 NocoBase CE 2.2.2 插件。插件提供 `notesWorkspace:*` API，并在 NocoBase 的设置界面注册管理员专用的笔记管理入口。

Viewer、Commenter、Editor、Owner 权限在服务端按记录校验。常规用户通过工作区 API 访问笔记，保留 NocoBase 原生笔记资源的服务端权限控制。文档编辑使用乐观修订号，保存时发现冲突返回 HTTP 409。

构建和安装参见[安装说明](../docs/installation.md)。插件许可为 [AGPL-3.0-or-later](LICENSE)。
