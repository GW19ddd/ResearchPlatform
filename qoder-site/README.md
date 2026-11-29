# qoder-site · Qoder Sites 静态演示站

本目录是 `qoder` 分支为 **Qoder Sites 部署**准备的静态演示站，不依赖任何后端。

## 为什么需要它

原项目 `growth-workbench` 是 FastAPI + React + SQLite 的全栈应用，直接丢给 Qoder Sites 会因为调不到后端 API 而变成空壳。本目录用单文件 HTML 完整呈现 10 个模块、示例数据与交互，Qoder Sites 免费版即可直接构建发布。

## 用 Qoder Sites 发布

1. 用 Qoder 打开本仓库，切到 `qoder` 分支。
2. 新建任务，输入：
   ```
   @sites 把当前仓库的 qoder-site 目录发布为站点。
   这是一个纯静态页面（单文件 index.html，无构建步骤、无后端依赖）。
   先生成预览，不要直接发布。
   ```
3. 检查预览（10 个模块 tab、示例数据、移动端布局）。
4. 点 Sites 面板右上角 **Publish**。
5. 在站点详情点 **Share → Change access scope → Anyone can access**，并确认 **Allow public access**。
6. 复制 `https://xxx.qoder.website/` 链接。

CLI 方式（已登录 Qoder CLI 时）：

```bash
qoder sites list
# 在会话中说 "Publish qoder-site as a site"，按提示确认
```

## 本地预览

直接用浏览器打开 `index.html`，或：

```bash
cd qoder-site
python3 -m http.server 8080
# 打开 http://localhost:8080
```
