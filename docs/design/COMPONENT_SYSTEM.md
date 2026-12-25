# Better Email 组件体系（shadcn/ui × Base UI × Tailwind CSS v4）

本文记录 2026-12-25 完成的组件体系改造。产品视觉与交互仍以
[UI/UX 规范](UI_UX_SPEC.md) 为准；组件库提供一致、可访问的行为和实现基础，
不改变 Better Email 克制、紧凑、原生的邮件客户端方向。

## 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 样式工具 | Tailwind CSS `4.3.5` + `@tailwindcss/vite` | 仅用于 `src/components/ui` 的组件实现 |
| 行为基础 | `@base-ui/react` `1.10.0` | 支持 React 18；按组件 tree-shaking |
| 源码组件 | shadcn/ui `base-nova`，CLI `4.24.1` | 源码位于 `src/components/ui`，由项目维护 |
| 类名工具 | `clsx` `2.1.1` + `tailwind-merge` `3.7.3` + CVA `0.7.1` | 统一在 `src/lib/utils.ts` 的 `cn()` |
| 动画工具 | `tw-animate-css` `1.5.0` | 仅提供 shadcn 浮层进入/离开动画 utility |

`components.json` 记录 shadcn 配置。当前已落地的原语只有实际使用的六个：
`Button`、`Badge`、`Input`、`Textarea`、`Switch`、`Select`。后续需要用其它
原语时通过 shadcn CLI 添加，并按下文适配图标和类名；不把未使用的组件源码留在仓库里
占用 Tailwind 扫描和构建预算。

## 设计 token 桥接

- 入口：`src/styles/shadcn.css`，由 `src/ui-2026.css` 在设计 token 之后导入。
- **不加载 Tailwind Preflight**。旧邮件工作区仍使用完整的手写 CSS；Preflight 的全局
  reset 会改变现有布局。仅加载 `tailwindcss/theme.css` 与 `utilities.css`，并在
  `@layer base` 中只为 `[data-slot]` 组件补齐 `box-sizing`。
- `@theme inline` 把 shadcn 语义色映射回 `--ui-*` / `--color-*`：
  主操作是现有克制的绿色 `--ui-accent`，浮层用 `--ui-surface`，边框用 `--ui-border`，
  焦点环用 `--color-focus`，危险色用 `--ui-danger`。浅色/深色继续由现有
  `[data-theme]` token 自动切换，浅色与深色不是两套组件。
- `--color-accent` 在旧 token 中代表品牌绿色，不能覆盖成 shadcn 的中性 hover 色。
  shadcn 菜单/选项的 hover 背景显式消费 `--ui-control-hover`。
- 保持系统字体 `--ui-font-sans`，不引入 Geist 或其它展示字体，不改现有字号层级。

## 已落地的组件与用法

### 通用按钮：全部产品界面已收敛

`src/components/ui/button.tsx` 使用 Base UI Button，并通过 `forwardRef` 兼容 React 18
的 ref 用法。CVA 变体为 `default / outline / secondary / ghost / destructive`，另设
渐进迁移用的 `variant="inherit"` 与 `size="auto"`：仅采用 Base UI 行为、焦点/禁用语义，
视觉继续由产品既有 CSS 和尺寸合同控制。基础样式不强制覆盖 `svg` 尺寸，保留 Tabler
图标 16 / 18 / 20px 的明确尺寸。

- **产品源码（`src/components`、`src/app`，除 `src/components/ui` 与测试）已没有裸
  `<button>` 标签。** 共 84 个组件文件导入共享 Button，覆盖桌面标题栏、侧栏、邮件
  列表/批量工具栏、阅读器工具栏与附件/安全提示、写信工具栏/菜单/发送按钮、移动端
  邮件头部/底栏/设置、系统对话框/提示条及设置中心。既有语义类名（如
  `reader-reply-action`、`composer-send`、`message-toast-*`）继续作为样式桥接。
- 设置中心操作按钮通过 `SettingsButton` 统一映射到默认/描边/危险/幽灵等 shadcn 变体，
  保留 `st-btn-*` 类用于设置密度。
- 全应用共用的确认弹窗、撤销条、发送撤回提示使用 shadcn 默认/幽灵/危险变体；弹窗计时、
  焦点陷阱、Esc、撤销状态机未改写。
- 新代码优先使用共享语义变体；只有迁移既有专属外观时才用 `inherit + auto`。图标按钮
  必须带 `aria-label` / `title`。

### 开关

`src/components/ui/switch.tsx` 使用 Base UI Switch，默认轨道 `36×20px`，滑块 `16px`，
选中使用主绿色，关闭使用强边框色，混合状态保留柔绿色并设置 `aria-checked="mixed"`。
外观由组件自身 Tailwind 类控制，不依赖原生 checkbox 的浏览器样式。

`SettingsSwitch` 现在是 `role="switch"`，由 Base UI 渲染视觉控件和隐藏表单输入。
设置搜索仍通过 `data-settings-search-control` 聚焦并高亮整行；测试与 UI smoke 不再
查找内部的 `input[type=checkbox]`，而检查 `[data-slot="switch"]` / `aria-checked`。

### 表单输入：全部邮件/设置文本控件已收敛

`Input`（Base UI Input）与 `Textarea`（原生 textarea）均提供 React 18 `forwardRef`，
可承接回调 ref、`aria-*`、`autoComplete`、`inputMode`、`data-gramm` 等原有属性。

- 设置中心全部文本控件通过两者实现，旧 `.st-field input` 的布局规则继续生效。
- 本次继续迁移邮件工作区、阅读器、写信与移动端：全局/移动搜索、登录账号与服务器、
  保存搜索/新建文件夹/重命名、邮件日期范围、稍后处理自定义时间、联系人搜索、写信主题/
  收件人/模板名称、移动设置搜索、新标签/重命名标签、快速回复编辑区。
- `Input` 共 29 个产品文件使用、`Textarea` 共 7 个。**产品源码已没有裸 `<textarea>`，
  `<input>` 仅保留 4 个领域 checkbox 控件**（邮件单选/组选/全选的 indeterminate 语义，
  以及首启引导的 checkbox 风格开关），不做通用文本输入替换。
- 既有专属几何（写信主题/正文、移动搜索栏、日期输入等）由旧 CSS 继续定义，因此不因
  Tailwind 默认高度或字号产生布局回归；Q/M 系列矩阵验证了 1024–1440、390–430、
  深/浅色与 125% / 150% 字体缩放。

### 下拉选择

`Select` 使用 Base UI Select 的 Root / Trigger / Value / Portal / Positioner / Popup /
Item 结构，并复用 Tabler 图标入口。

- 用于「服务器与协议」页的服务商与收信协议，替换该页的旧 `CustomSelect`。
- 必须给 Root 传 `items`，这样 `SelectValue` 显示 `Gmail`、`IMAP` 等人类可读标签，
  而不是 `gmail`、`imap` 原始值；测试覆盖标签和选项切换。
- Select 的弹层通过 Portal 挂到 `body`，不在 `.settings-modal` 内部。Positioner
  使用 `z-[10050]`：高于设置工作区 `200` 与普通对话框 `10000`。同时选项不放在
  `.settings-modal` 下，不会被设置页的 button reset 清掉边框/背景。
- Trigger 的 `.provider-select-trigger` 在 `settings-pages.css` 中显式映射
  `--st-*` 几何：服务商为紧凑宽度，协议为全宽，弹层选项使用现有浮层阴影、
  `--ui-control-hover`、圆角与检查图标。

### 状态胶囊

`SettingsBadge` 使用 Base UI `useRender` 基础的 shadcn Badge；`st-badge-*` 保留既有
五种语义色调（neutral / info / success / warning / danger）。

## 有意保留的领域实现

组件库不是要抹平邮件客户端的专属交互。以下继续保留产品实现、只复用共享基础控件与
同一套 token / 图标入口：

- 虚拟化邮件列表、选择模式/indeterminate 复选框、拖拽与滚动锚点；
- 阅读器的 iframe 安全渲染、远程图片策略、内嵌附件/会话恢复；
- 写信编辑器、草稿恢复、附件流式上传、原生窗口生命周期；
- Tauri 标题栏、原生窗口预热/释放、移动端推入导航；
- `CustomSelect`（设置页其余位置）以及 `CompactDropdown`、`ContextMenu` 的 top-layer/
  动画/focus-scope 协调逻辑：它们内部的触发按钮已经使用共享 Button，但菜单容器保留
  经专项测试的焦点与层级实现，不用通用下拉替换高风险边界；
- 设置加载/错误骨架与可访问性 live region。

迁移原则：**通用交互用共享原语，邮件领域状态机留在领域组件。** 新区域先写角色、键盘、
几何回归，再替换实现，不直接复制后台模板。

## 图标与可访问性约束

- 唯一图标入口是 `src/components/icons`（Tabler 线框）；`src/components/ui` 也只能从
  `../icons` 导入，不引入 lucide 或直接依赖 `@tabler/icons-react`。
- 默认图标尺寸遵守 16 / 18 / 20px 合同；不通过 CSS 压成 14px。
- Base UI 提供键盘导航、typeahead、隐藏表单字段与 ARIA 状态；测试应断言语义
  （role / aria-checked / data-checked），不依赖内部装饰 DOM。
- `src/components/ui/uiContract.test.mjs` 固化依赖/无 Preflight/token 桥接/图标入口/
  Button/Input/Textarea 覆盖范围与 smoke 选择器契约。

## 回归与体积记录

2026-12-25 在最终代码上验证：

- `npm test`：237 个测试文件、2085 个测试全部通过（含组件体系契约）。
- `npm run lint`：TypeScript 与 ESLint 0 error / 0 warning。
- `npm run test:ui`：`ALL_ASSERTIONS_PASSED`，覆盖桌面/移动、浅色/深色、125% / 150%
  字体缩放、邮件流转、写信、附件、标签、稍后处理；含下拉弹层可见性与 Esc 关闭步骤。
- `npm run test:ui:quality`：通过；缓存切换绘制 P50 约 34.3ms、P95 约 51.9ms，
  未发现裁切、重叠或设置页未铺满视口。
- `npm run build:verify`：架构、CSS 入口图与性能预算均通过。最终 JS 总计约
  1.627MB（最大单文件约 497KB），CSS 总计约 541KB（主入口约 292KB，gzip 约 44KB；
  预算上限 600KB）。未使用 UI 原语已从仓库移除，避免增加 CSS 体积。
- 视觉检查覆盖：默认收件箱/阅读器、深色写信、移动端写信与选择模式、附件重试、MCP
  150% 缩放、服务器与协议下拉展开态。所有改动仍为本地工作区修改，未提交或发布。
