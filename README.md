# 粮仓光语

微信原生小程序 + Express API + MongoDB（`tools` 库）。

## 首次导入（必须做）

1. 用微信开发者工具导入 **`F:\tuanqi\liangcang`**（不是 `miniprogram` 子目录）。
2. 打开「详情 → 本地设置」，勾选 **「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」**。
   小程序请求的是本机 `http://127.0.0.1:3010`，未勾选时请求会被工具直接拦截，界面会显示「请求被开发者工具拦住了」的错误态。
3. 确认 `appid`：工程配置只在根目录 `project.config.json`（`miniprogramRoot` 指向 `miniprogram/`，`appid` 为 `wx6c85a52ac2385329`）。本机调试项写进 `project.private.config.json`，该文件已加入 `.gitignore`，不要提交。

## 起服务

```bash
cd server
npm install
# 复制 .env.example 为 .env，填 MONGO_URI / MONGO_DB=tools / DATA_DRIVER=mongo / PORT=3010
node scripts/init-db.mjs   # 建集合、建索引、导入 11 条种子（幂等）
npm start                  # 监听 http://127.0.0.1:3010
```

验证：`GET http://127.0.0.1:3010/v1/content-pack` 应返回 `tips=7`、`recipes=4`。

`DATA_DRIVER`：`mongo` 用真实库；`memory` 用内存仓库（重启即清空，仅供无库环境）。生产环境缺 `MONGO_URI` 会启动失败，不会静默降级。

## 请求地址

`miniprogram/config.js` 按环境选择请求地址：开发版（`envVersion=develop`）用 `http://127.0.0.1:3010/v1`，体验版/正式版用生产域名 `https://mzapp.peacejoy.top/v1`。真机调试需在该域名下有小程序后台配置的合法请求域名。

>
> 控制台出现指向 `https://tcb-api.tencentcloudapi.com` 的请求由开发者工具自身（云开发能力探测）发起，本项目代码不使用云开发，与接口无关。

## 冒烟脚本

```bash
node scripts/smoke-miniprogram.mjs       # 页面与组件逻辑（需要服务在跑）
node scripts/verify-pack-error.mjs       # 加载失败态：域名被拦 / 服务未启动 / 超时 / 重试恢复
```

## 内容采集（B站 / 豆果美食 / 小红书）

采集脚本已迁移到后台服务项目 `GraceProject/admin-backend-node/scripts/crawl`：后台「采集数据 → 跑脚本」按钮会直接调用它，也可在 `admin-backend-node` 根目录手工执行。

```bash
node scripts/crawl/index.mjs --site bilibili --keywords "家常菜,厨房收纳" --limit 10 --with-video
node scripts/crawl/index.mjs --site douguo   --keywords "红烧肉" --limit 5
node scripts/crawl/index.mjs --site xiaohongshu --urls "https://www.xiaohongshu.com/explore/xxxx?xsec_token=..."
```

- 结果写入 `tools` 库 `collect_raw`（`status=raw`），按 `{platform, source_id}` 幂等，重复运行会跳过已采集内容。
- 视频/图片转存腾讯云 COS：`liangcang/collect/<平台>/<日期>/<内容ID>/`，数据库只存 COS 地址。
- `--dry-run` 只解析不入库、不上传；`--with-video` 才会下载 B站视频（未登录通常 480P 以内），`--max-video-mb` 控制体积上限。
- 小红书只支持笔记链接（`--urls`，含 `xhslink.com` 短链）：用移动端 UA 拿 SSG 内联数据，不需要登录态；关键词搜索与主页批量依赖签名接口，未实现。
- 未纳入的站点：下厨房（滑块验证）、美食杰/香哈（403）、美食天下（Cloudflare）。
