# 更新日志 / Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)（SemVer）。
更早版本请参见 [GitHub Releases](https://github.com/239573049/FastGateway/releases)。

## [Unreleased]

## [2.15.3] - 2026-12-22

### 修复 Fixed

- **FG-Link（Native AOT 出站 HTTP/3）**：在 `FastGateway.csproj` 显式启用 `<Http3Support>true</Http3Support>`，解决 .NET 10/11 Native AOT 默认将 `System.Net.SocketsHttpHandler.Http3Support` 设为 `false` 并裁剪出站 HTTP/3 客户端能力、导致节点加速探测 HTTP/3 时始终报错 `Requesting HTTP version 3.0 with version policy RequestVersionExact while unable to establish HTTP/3 connection.` 的问题。
- **FG-Link 链路探测**：手动触发「探测加速链路」的 HTTP/3 探测改用独立短生命周期连接池，避免命中共享连接池 10 分钟 Alt-Svc 失败黑名单缓存；同时在探测报错中透出 `InnerException` 具体原因便于排障。

## [2.15.2] - 2026-12-22

### 修复 Fixed

- **Docker 镜像（HTTP/3 / QUIC）**：修复 chiseled 运行镜像缺少 `libmsquic` 运行时依赖 `libnuma.so.1` 导致 `QuicConnection.IsSupported` 返回 `false`（控制台提示「未检测到 libmsquic」）的问题；构建阶段同步打包 `libnuma1` 共享库，补充 `libmsquic.so -> libmsquic.so.2` 软链，并将 `LD_LIBRARY_PATH` 更新为 `/app:/usr/lib`。

### 优化 Changed

- **Docker 镜像体积**：排除 `libmsquic` 包中 chiseled 镜像不使用的 `libmsquic.lttng.so.*` 追踪库，减少镜像体积约 7.9 MB。

## [2.15.1] - 2026-12-22

### 新增 Added

- **前端控制台全量重写（Arc UI）**：
  - 采用 Arc UI 开源组件库、`foundation.css` 语义 Token、CSS Modules 与 `motionTokensV2` 重写全部 17 个页面与全局外壳，移除 Ant Design、LobeHub UI、Tailwind CSS、Sonner、react-contexify 等旧版依赖（净减 548 个 npm 依赖包）。
  - 新增 8 种 Arc 强调色切换（海蓝 / 中性灰 / 紫罗兰 / 翡翠绿 / 琥珀黄 / 暖橙 / 珊瑚红 / 玫瑰粉）、无闪烁浅色 / 深色 / 跟随系统主题切换、全局 `⌘K` 命令面板与 `G + 快捷键` 双键导航。
  - **仪表盘**：新增实时运维状态条，展示实时 QPS、延迟（Avg / P95 / P99）、成功率、CPU / 内存、活跃连接（HTTP / WebSocket / TCP / UDP / 隧道）及运行时长；地理可视化排行改独立分栏，3D 地球数据轮询不再重置视角，支持全主题动态配色。
  - **服务与域名路由**：新建与编辑合并为统一抽屉，开放集群上游权重配置、内联启停、字段级行内校验与标签页错误提示；详情页展示服务名称与监听端口，合并精简流量管线与健康检查视图。
  - **安全中心**：限流策略补齐编辑 / 删除 / 行内启停完整 CRUD；访客详情改紧凑表格 + 详情抽屉（含 Jev 封禁证据与最近 20 条请求）；拦截日志新增 IP 与状态码筛选及一键封禁；登录风控按活跃标签 / 风控决策 / AI 模型评估分标签展示；访问控制补充地区选择器与删除确认。
  - **证书、端口转发、隧道与集群**：证书 DNS-01 验证改 3 步引导流程、自定义证书接入 `FileDropzone`；端口转发补充协议/状态筛选与实时连接 KPI；隧道新增视图切换、一次性密钥防误关提醒与覆盖重置；集群补齐完整一键加入链接、配置版本落后提示及退出 / 移除 / 解散高危确认弹窗。
  - **文件管理**：移除全部 `window.confirm()` 与右键依赖，改为 Arc 确认弹窗、上下文工具栏、键盘快捷键（`F2` / `Delete` / `Ctrl+C/X/V` / `Ctrl+S`）与文件属性抽屉。
  - **系统设置与系统信息**：设置页按常规配置 / 登录安全 / AI 风控与威胁扫描 / 节点加速分标签组展示并保留切换草稿；系统信息新增一键复制 Markdown 诊断报告。
- **节点间加速（FG-Link）与运行优化**：
  - 新增路由级节点间加速协议（FG-Link）配置、链路探测（HTTP/3 & HTTP/2 RTT）、连接预热后台服务及系统设置页遥测面板。
  - 升级 .NET 11 依赖至 `11.0.1` 并启用 `runtime-async=on`，优化网关统计、风控、限流、IP 匹配与请求转发链路。
- **网关安全头配置**：
  - 新增服务级 `FrameOptions`（默认 `SAMEORIGIN`，支持 `DENY` / `NONE`）与 `ReferrerPolicy`（默认 `no-referrer`，支持标准策略值 / `NONE`）配置；安全头改为「仅补齐、不覆盖」，上游已声明 `X-Frame-Options` 或 CSP `frame-ancestors` 时不再改写。

### 修复 Fixed

- **前端业务错误与契约修复**：
  - 修复限流规则更新接口 `UpdateRateLimit` 误用 `POST`（应为 `PUT`）的问题。
  - 修复后端 `ResultFilter` 对 `ValidationException` 返回 HTTP 200 `{ success: false }` 时，服务 / 路由 / 限流 / 黑白名单 / 隧道等操作静默报告成功的问题。
  - 修复 `ServerDto` 漏传 `FailoverMaxAttempts` 导致编辑服务时重置故障转移重试次数的问题。
  - 修复 `SystemResourceInfo` 字段名与后端 `SystemResourceDto` 不一致导致活跃连接计数为 0 的问题。
  - 修复登录页 Cloudflare Turnstile 验证失败后未重置、滑块 `pointercancel` 误计失败以及未鉴权首屏发出 `Bearer null` 请求的问题。
  - 修复证书列表排序自比较 Bug（`a.domain.localeCompare(b.domain)`）与风险预警重复计数问题。
  - 修复安全态势环形图 3 类拦截原因仅传 2 色及缺失拦截原因代码 `8` 的问题。
  - 修复访客详情页挂载时覆盖全局仪表盘时间范围及 `useUpload.retryTask` 在状态更新器内执行副作用的问题。

### 测试 Tests

- 新增 `FrameOptionsTests` 与 `ReferrerPolicyTests`，覆盖默认值、大小写、非法值回退、禁用、上游策略优先、配置与集群 round-trip。

## [2.15.0] - 2026-08-12

### 新增 Added

- **集群管理（多节点分布式网关）**：
  - 支持主（Master）/ 从（Worker）角色：主网关生成接入码，从网关粘贴接入码即可一键加入集群，无需手工同步配置。
  - 主网关通过 WebSocket 长连接向所有从节点推送**全量配置快照**（服务、域名路由、黑白名单、限流策略、L4 端口转发、证书及 PFX 文件），从节点自动落盘并热更新网关实例。
  - 节点心跳与在线状态展示，支持移除节点、从节点主动退出、解散集群；从节点不参与 ACME 证书续期（证书统一由主网关签发并下发）。
  - 新增「集群管理」前端页面与 `/api/v1/cluster` 接口组。
- **节点间二进制同步协议**：基于 **MessagePack（LZ4 压缩）** 的二进制编码，序列化经 Roslyn 源生成器完成，**完全兼容 Native AOT**（零反射）；证书文件以原生二进制传输，无 Base64 膨胀。
- **文件存储**：支持大文件分片上传。
- **系统设置**：支持配置请求日志保留时长。
- **网关**：服务级客户端 IP 来源配置（`X-Forwarded-For` / `X-Real-IP` / `CF-Connecting-IP`），适配 CDN / 多层代理场景。

### 优化 Changed

- **限流引擎重写**：移除 `AspNetCoreRateLimit` 依赖，改用 .NET 内置 `System.Threading.RateLimiting` 实现按 IP 分区的固定窗口限流；未命中规则的请求零额外开销，空闲分区自动回收。
- **静态站点**：响应携带 `ETag` / `Last-Modified` 并支持协商缓存（命中返回 304，省去响应体传输）；文件探测合并为单次 `stat`，优化 `try_files` 查找。
- **统计链路性能**：UV 去重集合内存封顶、响应时间改用无锁环形缓冲、GeoIP / User-Agent 解析引入两代缓存、SQLite 批量写入复用参数对象、客户端 IP 按 `Span` 切片解析。
- **配置服务并发安全**：所有读写在锁内完成、读取返回副本，杜绝 API 修改配置时并发枚举异常。
- **前端**：证书、限流、安全、隧道、端口转发等页面补齐入场 / 列表动画，服务卡片信息布局改进。

### 修复 Fixed

- **ACME（AOT）**：修复挑战验证阶段匿名 `{}` 载荷在 Native AOT 下无 `JsonTypeInfo` 导致崩溃的问题；修复 `internal` 载荷属性被裁剪导致 finalize CSR 为空的问题。

## [2.14.0] - 2026-07-03

### 新增 Added

- **证书管理**：支持上传用户自定义证书，兼容 **PFX / P12** 与 **PEM / CRT** 两种格式，自动读取有效期与颁发机构。
- **证书管理**：支持 **泛域名证书**（如 `*.example.com`），通过 Let's Encrypt **DNS-01** 手动验证方式申请（生成 `_acme-challenge` TXT 记录，添加生效后一键签发）。
- **证书管理**：SNI 支持泛域名匹配（`a.example.com` 命中 `*.example.com`）。
- **网关**：支持路由级健康检查，可配置检查路径、Interval、Timeout，并在界面展示健康状态。
- **网关**：新增集群请求故障转移（failover）控制。
- **网关**：新增请求超时配置，增强服务稳定性。
- **构建**：Release 工作流新增 Linux / Windows / macOS 的 x64 与 arm64 全平台产物。
- **构建**：Docker 镜像改为 `linux/amd64` + `linux/arm64` 多架构发布。

### 修复 Fixed

- 修复 **HTTPS 重定向未生效** 的问题：`Server.RedirectHttps` 此前从未被消费，现在网关会在 ACME 校验之后将 80 端口的明文请求跳转到 HTTPS（不影响 HTTP-01 证书签发）。
- 修复隧道断开后网关无法自动重连的问题。

### 优化 Changed

- 性能优化。
- 更新 Dockerfile 与 CI 配置，优化 Node.js 环境与构建流程。
- 更新网关镜像仓库地址。
- 自定义上传及泛域名证书不参与 HTTP-01 自动续期（泛域名需手动 DNS 验证续期）。

### 文档 Docs

- README（中文 / 英文）补充证书管理说明（自动申请 / 泛域名 DNS-01 / 上传自定义证书）与多平台下载说明。
