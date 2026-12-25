/**
 * 产品图标的唯一入口。
 *
 * 规则（见 docs/research/icon-library-research.md）：
 * - 业务代码只从这里引入图标，页面与组件内不得直接 import 图标库。
 * - 图标族统一为 Tabler Icons（24×24 网格）；描边宽度由
 *   `src/styles/global.css` 的 `--ui-icon-stroke` 全局控制，调用点不要再传 `stroke`。
 * - 尺寸只允许 16 / 18 / 20（见 UI_UX_SPEC 图标系统一节）。
 * - 导出名沿用历史语义（如 `Trash2`、`LoaderCircle`），是为了让调用点保持稳定；
 *   如需重命名，改这里一处即可。
 *
 * 已知字形差异（Tabler 与 lucide 画法不同，已在真实尺寸下核对）：
 * - Tabler 的 `IconShieldCheck` / `IconShieldExclamation` 把勾、感叹号画在盾牌
 *   右下外侧；在 16–18px 的正常阅读尺寸下，主体轮廓会被切成缺口，容易被看成
 *   未加载完的圆环。因此安全语义保留完整盾牌轮廓，警示语义改用清晰可辨的三角。
 */
import type { TablerIcon } from '@tabler/icons-react';

export type { IconProps, TablerIcon } from '@tabler/icons-react';

/** 图标组件类型，用于 props 声明（替代原先的 `LucideIcon`）。 */
export type IconComponent = TablerIcon;


/* 通用动作 */
export {
  IconPlus as Plus,
  IconMinus as Minus,
  IconCheck as Check,
  IconX as X,
  IconCopy as Copy,
  IconSearch as Search,
  IconDownload as Download,
  IconUpload as Upload,
  IconDeviceFloppy as Save,
  IconRefresh as RefreshCw,
  IconRotateClockwise as RotateCw,
  IconRotateClockwise2 as RotateCcw,
  IconZoomIn as ZoomIn,
  IconZoomOut as ZoomOut,
  IconArrowsMaximize as Maximize2,
  IconSquare as Square,
  IconPin as Pin,
  IconPinnedOff as PinOff,
  IconExternalLink as ExternalLink,
  IconLink as Link2,
  IconEye as Eye,
  IconEyeOff as EyeOff,
  IconLoader2 as Loader2,
  IconLoader2 as LoaderCircle,
  IconDots as MoreHorizontal,
  IconChevronDown as ChevronDown,
  IconChevronUp as ChevronUp,
  IconChevronLeft as ChevronLeft,
  IconChevronRight as ChevronRight,
  IconSelector as ChevronsUpDown,
  IconMenu2 as Menu,
  IconArrowLeft as ArrowLeft,
  IconSortDescending as ArrowDownWideNarrow,
  IconSortAscending as ArrowUpWideNarrow,
} from '@tabler/icons-react';

/* 邮件语义 */
export {
  IconMail as Mail,
  IconMailOpened as MailOpen,
  IconMailbox as Mailbox,
  IconInbox as Inbox,
  IconSend as Send,
  IconArrowBackUp as Reply,
  IconArrowBackUpDouble as ReplyAll,
  IconArrowForwardUp as Forward,
  IconArchive as Archive,
  IconTrash as Trash2,
  IconStar as Star,
  IconStarOff as StarOff,
  IconPaperclip as Paperclip,
  IconAt as AtSign,
  IconFilePencil as FileSignature,
  IconVolume as Volume2,
  IconVolumeOff as VolumeX,
  IconFilter2 as ListFilter,
  IconList as List,
  IconListCheck as ListChecks,
  IconListNumbers as ListOrdered,
  IconClock as Clock,
  IconClockHour3 as Clock3,
  IconCalendarEvent as CalendarDays,
  IconCalendarClock as CalendarClock,
  IconTag as Tag,
  IconBallpen as PenLine,
  IconPencil as Pencil,
  IconPencil as Edit3,
  IconTextSize as Type,
  IconBold as Bold,
  IconItalic as Italic,
  IconUnderline as Underline,
  IconAlignLeft as AlignLeft,
  IconAlignCenter as AlignCenter,
  IconHighlight as Highlighter,
  IconEraser as Eraser,
  IconArrowBackUp as Undo2,
  IconArrowForwardUp as Redo2,
} from '@tabler/icons-react';

/* 文件夹与文件 */
export {
  IconFile as File,
  IconFileText as FileText,
  IconPhoto as FileImage,
  IconFileZip as FileArchive,
  IconFileMusic as FileAudio,
  IconMovie as FileVideo,
  IconFileSpreadsheet as FileSpreadsheet,
  IconFileChart as FileChartColumn,
  IconFileUpload as FileUp,
  IconFileDownload as FileDown,
  IconFolderOpen as FolderOpen,
  IconFolder as FolderOutline,
  IconFolderPlus as FolderPlus,
  IconFolderSymlink as FolderInput,
  IconDatabase as HardDrive,
  IconPhoto as ImageIcon,
  IconPhotoOff as ImageOff,
} from '@tabler/icons-react';

/* 状态与安全 */
export {
  IconSignature as Signature,
  IconAutomation as Workflow,
  IconInfoCircle as Info,
  IconAlertCircle as AlertCircle,
  IconAlertTriangle as AlertTriangle,
  IconCircleCheck as CheckCircle2,
  IconShield as ShieldCheck,
  IconAlertTriangle as ShieldAlert,
  IconShieldOff as ShieldOff,
  IconRosetteDiscountCheck as BadgeCheck,
  IconKey as KeyRound,
  IconFlask as FlaskConical,
  IconSparkles as Sparkles,
  IconWand as Wand2,
  IconWand as WandSparkles,
} from '@tabler/icons-react';

/* 界面与窗口 */
export {
  IconServer as Server,
  IconAddressBook as ContactRound,
  IconTemplate as LayoutTemplate,
  IconSettings as Settings,
  IconAdjustmentsHorizontal as Settings2,
  IconAdjustmentsHorizontal as SlidersHorizontal,
  IconDeviceDesktop as Monitor,
  IconMoon as Moon,
  IconMoonStars as MoonStar,
  IconSun as Sun,
  IconLayoutSidebar as PanelLeft,
  IconLayoutSidebarLeftCollapse as PanelLeftClose,
  IconLayoutBottombarCollapse as PanelBottomClose,
  IconStack2 as Layers3,
  IconKeyboard as Keyboard,
  IconCoffee as Coffee,
  IconMessage as MessageSquare,
  IconMessage as MessageSquareText,
  IconUser as UserRound,
  IconUsers as Users,
  IconUsersGroup as UsersRound,
  IconUserPlus as UserPlus,
  IconBrandGithub as Github,
  IconPlug as PlugZap,
  IconLanguage as Languages,
} from '@tabler/icons-react';
