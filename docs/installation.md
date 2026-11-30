# 在空白 NocoBase 实例安装

1. 安装并启动 NocoBase CE 2.2.2，使用一个专用的 PostgreSQL 数据库。在 NocoBase 中启用文件管理插件。
2. 在仓库根目录运行 `npm --prefix nocobase-workspace ci`、`npm --prefix nocobase-workspace run build` 和 `npm --prefix nocobase-plugin-notes-workspace run build`。
3. 执行 `npm pack ./nocobase-plugin-notes-workspace`，在 NocoBase 的插件管理器安装并启用生成的 `@local/plugin-notes-workspace` 包。数据库表由插件初始化。普通角色通过 `notesWorkspace` 访问记录，保留原生 `notes:*` 和其他内部工作区资源的管理员权限限制。
4. 部署前端 `nocobase-workspace/dist/` 到同源 `/workspace/`，将 NocoBase 请求转发给运行时。Nginx 示例的静态目录和环回端口可按实际环境调整。
5. 用测试账号登录 `/workspace/`，新建一篇测试笔记，并使用第二个非管理员账号验证默认私人笔记和附件的访问控制。

```nginx
server {
    listen 127.0.0.1:8080;
    server_name localhost;
    root /srv/perceptleap/public;

    location = /workspace { return 308 /workspace/; }
    location ^~ /workspace/ {
        try_files $uri $uri/ /workspace/index.html;
    }
    location ^~ /storage/uploads/ { return 404; }
    location / {
        proxy_pass http://127.0.0.1:13000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
    }
}
```

NocoBase 运行时监听环回地址或内部网络。需要对外访问时，在代理入口启用 HTTPS，由工作区的鉴权下载入口提供笔记附件。

可选的 AI 服务凭证在 NocoBase 服务端配置。前端构建变量只接受员工和模型服务标识。

NocoBase CE 2.x 使用其自身的[许可](https://nocode.nocobase.com/en/agreement)。部署的 NocoBase 界面保留其品牌和许可声明。
