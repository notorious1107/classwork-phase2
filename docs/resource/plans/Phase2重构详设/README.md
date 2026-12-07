# Phase 2 重构详设 · 目标目录与实施入口

应用基线 `03fbb29`，审查仓库起点 `bfaf987`，核对日期 2026-12-07。**从测试开始。第一笔改动先证明“移动到子目录的测试仍然会执行，漏掉一个会失败”。** 下图是最终交付目录。各路径的引入批次、接口与依赖分别在 01、02、03 章，承载的数据与端到端调用在 04、05 章。应用沿用原生浏览器 ES 模块、Node HTTP、SQLite 和现有 Web/API 两个进程。[上层迁移方案](../Phase2收尾-测试体系与应用分层重构.md)

2026-12-07 已按此目录完成 INC-018，应用版本 `8095bf8`。128 个路径均已落地。下文保留实施前的设计与基线核查，现行模块和复验入口见[系统架构](../../architecture/系统架构.md)、[逐批记录](../../../开发记录/INC-018.md)与[新旧版切换复验脚本](验证版本切换.mjs)。

| 阅读顺序 | 用来做什么 |
| --- | --- |
| [01 · 测试目录与逐文件契约](01-测试目录与逐文件契约.md) | 从第一个提交开始做。查每个测试文件与夹具的职责、输入、直接依赖，按原文件和行号搬运 81 个顶层用例和 25 个子项。 |
| [02 · 后端文件与接口](02-后端文件与接口.md) | 查 46 个后端目标文件及演示脚本的归属、旧函数去向、直接导入、注入依赖、函数签名，再从 40 个 HTTP 操作定位到处理函数。 |
| [03 · 前端文件与页面流程](03-前端文件与页面流程.md) | 查 5 个现有文件和 18 个新模块。覆盖页面工厂、状态所有者、导航生命周期、资源映射与逐页迁移。 |
| [04 · 数据字典与存储契约](04-数据字典与存储契约.md) | 查 HTTP 对象、枚举、空值、数组和 14 张表。DAO 返回值、条件写命令与请求上下文在 02 的内部类型章节。 |
| [05 · 需求到执行链路](05-需求到执行链路.md) | 从 23 项师生需求找到相应页面、Service、DAO，然后沿 15 条流程核对每一步传递的数据、拒绝条件和回执。 |

## 完整目标目录

以下以应用仓库为根。`+` 表示新路径，包含迁移已有实现至新文件。`~` 表示修改现有文件。`=` 表示沿用原文件。树中的计划路径均为拟实施结果。测试文件合并/拆分关系见 01 的旧用例对照，退出的后端旧路径见 02 的旧文件退出表。

```text
classwork-repo/
├── .gitignore  =
├── AGENTS.md  =
├── package-lock.json  ~
├── package.json  ~
├── playwright.config.mjs  +
├── README.md  ~
├── .github/
│   └── workflows/
│       └── test.yml  +
├── backend/
│   ├── app.mjs  ~
│   ├── roster.mjs  ~
│   ├── server.mjs  =
│   ├── services.mjs  +
│   ├── store.mjs  ~
│   ├── adapters/
│   │   ├── grade-workbook.mjs  +
│   │   ├── passwords.mjs  +
│   │   └── roster-file.mjs  +
│   ├── controllers/
│   │   ├── assignments.mjs  +
│   │   ├── auth.mjs  +
│   │   ├── mistakes.mjs  +
│   │   ├── remediation.mjs  +
│   │   ├── reports.mjs  +
│   │   ├── roster.mjs  +
│   │   └── work.mjs  +
│   ├── dao/
│   │   ├── accounts.mjs  +
│   │   ├── assignments.mjs  +
│   │   ├── classes.mjs  +
│   │   ├── mistakes.mjs  +
│   │   ├── previews.mjs  +
│   │   ├── remediation.mjs  +
│   │   ├── reports.mjs  +
│   │   └── submissions.mjs  +
│   ├── db/
│   │   ├── open.mjs  +
│   │   ├── preview-schema.mjs  +
│   │   ├── roster-schema.mjs  +
│   │   ├── schema.mjs  +
│   │   └── transaction.mjs  +
│   ├── domain/
│   │   ├── analytics.mjs  +
│   │   ├── calendar.mjs  +
│   │   ├── expressions.mjs  +
│   │   ├── papers.mjs  +
│   │   ├── questions.mjs  +
│   │   ├── records.mjs  +
│   │   ├── validation.mjs  +
│   │   └── work.mjs  +
│   ├── http/
│   │   ├── router.mjs  +
│   │   └── transport.mjs  +
│   └── services/
│       ├── assignment-access.mjs  +
│       ├── assignments.mjs  +
│       ├── auth.mjs  +
│       ├── mistakes.mjs  +
│       ├── remediation.mjs  +
│       ├── reports.mjs  +
│       ├── roster.mjs  +
│       └── work.mjs  +
├── docs/
│   ├── commit-policy.md  =
│   ├── requirements-01.md  =
│   └── verification-01.md  =
├── frontend/
│   ├── app.mjs  ~
│   ├── index.html  =
│   ├── server.mjs  ~
│   ├── student-roster-template.xlsx  =
│   ├── style.css  =
│   └── modules/
│       ├── api-client.mjs  +
│       ├── deadline.mjs  +
│       ├── draft-session.mjs  +
│       ├── mount-app.mjs  +
│       ├── navigation.mjs  +
│       ├── paper-summary.mjs  +
│       ├── recovery.mjs  +
│       ├── ui.mjs  +
│       └── pages/
│           ├── session.mjs  +
│           ├── student-home.mjs  +
│           ├── student-mistakes.mjs  +
│           ├── student-work.mjs  +
│           ├── teacher-analytics.mjs  +
│           ├── teacher-calendar.mjs  +
│           ├── teacher-publish.mjs  +
│           ├── teacher-records.mjs  +
│           ├── teacher-report.mjs  +
│           └── teacher-roster.mjs  +
├── scripts/
│   ├── case-reporter.mjs  +
│   ├── check.mjs  ~
│   ├── demo.mjs  ~
│   ├── discover.mjs  +
│   ├── run-tests.mjs  +
│   └── start.mjs  =
└── tests/
    ├── scenarios.json  +
    ├── browser/
    │   ├── classroom.spec.mjs  +
    │   ├── drafts.spec.mjs  +
    │   └── export.spec.mjs  +
    ├── dao/
    │   ├── publication.test.mjs  +
    │   ├── report-roster.test.mjs  +
    │   └── submission.test.mjs  +
    ├── fixtures/
    │   ├── analytics.mjs  +
    │   ├── corrections.mjs  +
    │   ├── history.mjs  +
    │   ├── papers.mjs  +
    │   └── previews.mjs  +
    ├── http/
    │   ├── accounts.test.mjs  +
    │   ├── assignments.test.mjs  +
    │   ├── export.test.mjs  +
    │   ├── journey.test.mjs  +
    │   ├── mistakes.test.mjs  +
    │   ├── reports.test.mjs  +
    │   ├── rollback.test.mjs  +
    │   ├── submissions.test.mjs  +
    │   └── transport.test.mjs  +
    ├── migration/
    │   ├── class-history.test.mjs  +
    │   └── preview-attempt.test.mjs  +
    ├── service/
    │   ├── accounts.test.mjs  +
    │   ├── mistakes.test.mjs  +
    │   ├── publish.test.mjs  +
    │   ├── reports.test.mjs  +
    │   └── work.test.mjs  +
    ├── support/
    │   ├── database.mjs  +
    │   ├── dom.mjs  +
    │   ├── http.mjs  +
    │   └── site.mjs  +
    ├── ui/
    │   ├── draft-recovery.test.mjs  +
    │   ├── journey.test.mjs  +
    │   ├── mistakes.test.mjs  +
    │   ├── publish.test.mjs  +
    │   ├── reports.test.mjs  +
    │   ├── roster.test.mjs  +
    │   └── workbook.test.mjs  +
    └── unit/
        ├── papers.test.mjs  +
        ├── roster-file.test.mjs  +
        ├── runner.test.mjs  +
        └── work-rules.test.mjs  +
```

共 128 个目标文件。其中 108 个使用新路径，20 个沿用原路径。当前应用仓跟踪的 49 个文件中，另有 29 个原路径在迁移后退出（12 个旧后端文件、12 个旧测试文件、5 个旧夹具）。新增路径的数目包含拆出的页面、迁移后的旧用例与纯函数。每批只创建当批有调用方或验收任务的文件。

01、02、03 之外沿用的六个文件也有明确归属：

| 原路径 | 归属、职责与直接依赖 |
| --- | --- |
| `.gitignore` | 应用仓的本地输出规则。已有 `test-results/`、`coverage/`、运行时数据和依赖目录忽略项。 |
| `AGENTS.md` | 应用开发协作入口，指向原有小步提交规范。 |
| `docs/commit-policy.md` | 开发仓的提交与交付约定，供开发者执行。 |
| `docs/requirements-01.md` | 保存首版业务范围，供 README 和首轮验证追溯。当前完整能力由审查仓的已实现需求表追踪。 |
| `docs/verification-01.md` | 首轮历史验证档案，记录已有测试证据。 |
| `scripts/start.mjs` | 读取项目根，启动 `backend/server.mjs` 和 `frontend/server.mjs` 两个子进程，管理退出。启动命令和部署路径保持兼容。 |

## 跨模块的边如何读

```mermaid
flowchart TD
  Page[具体页面实例] -->|委托请求| Client[api-client]
  Client -->|HTTP 和 Cookie| Web[frontend/server]
  Web -->|HTTP 代理| Router[backend/http/router]
  Router -->|RequestContext| C[业务 Controller]
  C -->|Session 和用例参数| S[业务 Service]
  S -->|数据操作| D[DAO]
  S -->|普通值| Policy[题目和作答规则]
  S -->|同步回调| Tx[事务执行器]
  D --> SQL[(同一个 SQLite 连接)]
  Tx --> SQL
  Start[backend/app] --> Assembly[backend/services]
  Assembly -->|绑定连接和依赖| S
  Assembly --> D
```

图中 Web → 路由是运行期 HTTP，Router → Controller 是分派，Controller → Service 大多由组装时注入。DAO 写操作经过调用方持有的事务边界。具体文件能否 `import` 另一文件，以 02 和 03 的“直接依赖”列为准。例如查询学情需要读取待发布补练，`services/reports.mjs` 调用 `dao/remediation.mjs`。发布补练要检查错漏学生，`services/remediation.mjs` 则调用 `dao/reports.mjs` 和纯统计规则。两项需求共享数据，两个 Service 的构造顺序仍是单向的。

## 第一批怎样逐步做

| 顺序 | 只在这一步做什么 | 看到什么才往下走 |
| --- | --- | --- |
| A1　记录原始样本 | 在 `03fbb29` 用现有命令保存测试文件、完整名称、父子关系和结果。新增 `tests/scenarios.json`，记录来源提交、路径、旧行号、预期和稳定编号。先在原位置给测试标题加编号，用原入口复跑。 | 12 个测试文件、81 个顶层用例和 25 个子项逐一对应。三个旧预览表变体各有一项。 |
| A2　让漏跑变成失败 | 新增 `scripts/discover.mjs`、`scripts/run-tests.mjs`、`scripts/case-reporter.mjs` 和 `tests/unit/runner.test.mjs`。修改 `scripts/check.mjs` 与 `package.json`，新入口先运行仍在旧位置的测试，新自测以 `origin:null` 登记。 | 临时目录中的嵌套测试能被列出并执行。漏掉文件、必跑项被跳过、嵌套源码有语法错误，三项各自导致非零退出，并指明位置。 |
| A3　只搬一条师生业务 | 先搬成绩导出。提取 `tests/support/{database,site,http}.mjs` 和实际需要的夹具。在基线与候选两个独立副本分别跑旧 `tests/grade-export.test.mjs` 和新 `tests/http/export.test.mjs`，使用相同种子、各自临时库。候选副本同步移除旧路径，更新登记表。 | 比较状态码、文件名、MIME、缓存策略，读回工作簿比对班级行、学号的文本类型、数字 0 和未交空格。每个响应的 Content-Length 与自己的字节长度一致。文件可单跑，全套只运行一次该场景。 |
| A4　依对照表逐组搬 | 迁移余下 API、历史库、纯规则和页面测试。提取 `tests/support/dom.mjs`。此时 jsdom 仍使用原页面启动方法。 | 全部原断言有对应场景，分组可单跑。在两个独立时区进程跑全套。记录新增发现器测试，因此新总数可超过 106。 |
| B　锁住迁移边界 | 在现有应用上补全 HTTP 契约、事务回滚和 Chromium 旅程，启用全套命令与应用仓 CI。 | 40 项操作逐项对应成功及适用的拒绝场景。普通预览和定向补练都测一次中途失败再重试。真实浏览器可发布、作答、处理冲突、下载并回读 Excel。 |

## 第一条生产代码迁移怎样交付

**C 批从“按班查成绩与导出”贯通三层。** 先保留原认证和其他路由，复用同一已认证操作者。调整入口使新旧处理选择只发生一次，请求体只能读一次。先迁 `listReportStudents` 及它所需的读取函数，再提取报告计算和文件编码，最后将报告 JSON 与 XLSX 的两条路径切到新 Controller。本批给尚未迁移的调用方保留原入口，后续新模块有实际调用时再接入组装函数。

这笔改动需要能解释两条具体依赖。页面指定班级调用 `controllers/reports.getReport → services/reports.getReport → dao/reports.listReportStudents` 得到 `ReportView`。导出调用 `controllers/reports.exportGrades → services/reports.exportGrades`，用同一个报告读模型计算，再交给 `adapters/grade-workbook.gradeWorkbook` 生成 `{buffer,disposition}`。两者都要核对同一份作业名单。JSON 缺班级参数时返回全卷，XLSX 缺班级时返回 400。中间对象和样板数据见[流程 09](05-需求到执行链路.md#flow-09)。

其后 D 迁账号和名单，E 迁普通发布，F 迁作答和评分，G 迁历史、订正与定向补练，H 拆前端，I 做生产依赖预检与回退演练。每批以自己的 Controller / Service / DAO 或页面链为提交边界，验收过后才撤掉对应旧处理器。生产依赖、脚本、历史数据和内网发布的逐批退出条件见[原方案](../Phase2收尾-测试体系与应用分层重构.md)。

## 这份设计如何核对

2026-12-07 在基线应用上起独立内存 SQLite 和随机端口，通过真实 HTTP 使用教师、学生会话和两个班，走通 40 个不同的方法与路径组合。核查了普通预览首发 201、原请求重放 200、无班级的全卷报告与导出的不同响应、旧版本不同答案的 409 冲突。随后用相同答案的旧版本正式交卷，得到 90 分，正确订正后领取并提交同类题，最后从常错题生成并定向发布 5 题补练。14 张表从新建库读取。上述数据是现有行为的实测对照。新模块的接口、CI 和浏览器套件在后续批次实施和验收。
