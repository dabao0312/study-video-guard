# 隐私政策（Privacy Policy）

**视频学习监督（study-video-guard）**

最后更新：2026-12-16

## 我们收集什么

**不收集任何数据。** 本扩展没有任何网络请求，没有服务器，没有第三方分析、广告或遥测组件。你的数据不会离开你的设备。

## 本地存储了什么

以下信息仅保存在浏览器本机扩展存储（`chrome.storage.local`）中：

| 数据 | 内容 | 保留期限 |
|---|---|---|
| 视频观看记录 | 页面标题、来源域名、B 站分区与 UP 主、播放起止时间与时长、是否静音、视频总长 | 自动滚动清理，仅保留最近 14 天 |
| 拦截记录 | 拦截时间、判定理由、申诉记录 | 同上 |
| 设置 | 总开关、严格模式 | 持续保留 |
| 申诉豁免 | 被豁免页面及其到期时间（最长 30 分钟） | 到期自动失效 |

## 权限用途

本扩展仅申请两个权限，均用于本地功能：

- **tabs**：读取标签页的标题与地址，用于在本地判定视频内容是否与学习相关，并生成观看记录
- **storage**：在本机保存上述记录与设置

两个权限均不涉及任何数据传输。

## 用户控制

- 拦截功能可通过扩展弹窗中的开关随时整体关闭
- 可随时卸载扩展；卸载时 `chrome.storage.local` 中的全部数据随之清除
- 导出的 CSV 数据由用户自行处理，扩展不发送任何副本

## 家长监护场景说明

本扩展面向家长监护与自律场景，设计上要求对使用者透明：

- 拦截时在页面上显示提醒卡片及判定理由，使用者可见
- 使用者可通过「这是学习内容，继续播放」提出申诉并获得 30 分钟豁免
- 扩展在浏览器工具栏常驻可见，不隐藏运行状态

我们不建议、也不支持将本扩展用于对不知情者的隐蔽监控。

## 联系方式

通过 GitHub 仓库Issues 反馈：https://github.com/dabao0312/study-video-guard/issues

---

## Privacy Policy (English Summary)

This extension collects **no data**. It makes no network requests, contacts no servers, and includes no analytics, advertising, or telemetry. Video viewing records, interception logs, and settings are stored only in the browser's local extension storage (`chrome.storage.local`) and automatically purged after 14 days. The two requested permissions (`tabs`, `storage`) are used solely for local content classification and record keeping. All data is removed when the extension is uninstalled. The extension is designed for transparent parental-supervision and self-discipline use: every interception is displayed to the user with its reason, and the user can appeal for a 30-minute exemption. Covert monitoring of unaware individuals is not supported. Feedback: https://github.com/dabao0312/study-video-guard/issues

> AI生成
