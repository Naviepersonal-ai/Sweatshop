import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  BadgeCheck,
  Bell,
  Box,
  Building2,
  Camera,
  SwitchCamera,
  Images,
  Grid3x3,
  Timer,
  HandMetal,
  BicepsFlexed,
  Smile,
  Volume2,
  VolumeX,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CirclePause,
  Clipboard,
  Coffee,
  Command,
  Copy,
  Cpu,
  Database,
  DoorOpen,
  Download,
  Ear,
  Eye,
  Filter,
  Folder,
  Gauge,
  Hand,
  Heart,
  Globe,
  Gamepad2,
  House,
  BookOpen,
  History,
  Info,
  Keyboard,
  Laptop,
  Layers,
  LayoutGrid,
  ListFilter,
  Map,
  Maximize,
  Menu,
  MessageSquare,
  MessagesSquare,
  Megaphone,
  Minus,
  Monitor,
  AppWindow,
  CodeXml,
  FileCode2,
  Scan,
  Minimize,
  Image,
  Moon,
  MousePointer2,
  Move,
  Network,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plug,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  SquareTerminal,
  Sun,
  Trash2,
  Trophy,
  Crown,
  Unplug,
  User,
  UserRound,
  Users,
  WandSparkles,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide'
const icons = {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  BadgeCheck,
  Bell,
  Box,
  Building2,
  Camera,
  SwitchCamera,
  Images,
  Grid3x3,
  Timer,
  HandMetal,
  BicepsFlexed,
  Smile,
  Volume2,
  VolumeX,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CirclePause,
  Clipboard,
  Coffee,
  Command,
  Copy,
  Cpu,
  Database,
  DoorOpen,
  Download,
  Ear,
  Eye,
  Filter,
  Folder,
  Gauge,
  Hand,
  Heart,
  Globe,
  Gamepad2,
  House,
  BookOpen,
  History,
  Info,
  Keyboard,
  Laptop,
  Layers,
  LayoutGrid,
  ListFilter,
  Map,
  Maximize,
  Menu,
  MessageSquare,
  MessagesSquare,
  Megaphone,
  Minus,
  Monitor,
  AppWindow,
  CodeXml,
  FileCode2,
  Scan,
  Minimize,
  Image,
  Moon,
  MousePointer2,
  Move,
  Network,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plug,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  SquareTerminal,
  Sun,
  Trash2,
  Trophy,
  Crown,
  Unplug,
  User,
  UserRound,
  Users,
  WandSparkles,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
}
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export function icon(name, size = 17) {
  const paths = icons[name] || icons.Info
  return (
    '<svg class="icon" aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    paths
      .map(
        ([tag, attrs]) =>
          '<' +
          tag +
          ' ' +
          Object.entries(attrs)
            .map(([k, v]) => k + '="' + v + '"')
            .join(' ') +
          '/>'
      )
      .join('') +
    '</svg>'
  )
}
export const brand = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini' }
export function mark(p) {
  const art =
    p === 'codex'
      ? '<path d="m9 8 4 4-4 4M14 16h3M7 20h10c6 0 6-16 0-16H7C1 4 1 20 7 20Z" fill="none" stroke="currentColor" stroke-width="2"/>'
      : p === 'claude'
        ? Array.from(
            { length: 12 },
            (_, i) =>
              '<path d="M12 11 V2" stroke="currentColor" stroke-width="2.3" transform="rotate(' +
              i * 30 +
              ' 12 12)"/>'
          ).join('')
        : '<path d="M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0" fill="currentColor"/>'
  return (
    '<svg class="provider ' +
    esc(p) +
    '" aria-hidden="true" width="19" height="19" viewBox="0 0 24 24">' +
    art +
    '</svg>'
  )
}
export const states = {
  starting: 'Starting',
  working: 'Working',
  editing: 'Editing files',
  running: 'Running commands',
  testing: 'Testing',
  approval: 'Waiting for approval',
  waiting: 'Waiting for agent',
  stopped: 'Stopped',
  completed: 'Completed',
  failed: 'Failed',
  disconnected: 'Disconnected',
  unknown: 'Unknown',
}
export const colors = {
  starting: '#7adbfc',
  working: '#5bddab',
  editing: '#6bdbfd',
  running: '#a6acff',
  testing: '#d3a4ff',
  approval: '#ffc560',
  waiting: '#ffd698',
  completed: '#87d6b1',
  failed: '#ff8078',
  disconnected: '#9093aa',
  stopped: '#9193aa',
  unknown: '#a6aabe',
}
export const resting = (s) => ['completed', 'stopped'].includes(s)
export const active = (s) => ['starting', 'working', 'editing', 'running', 'testing'].includes(s)
export const blocked = (s) => ['approval', 'waiting', 'failed'].includes(s)
export const pad = (v) => String(v).padStart(2, '0')
export const time = (ms) =>
  ms
    ? new Date(ms).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '—'
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const sec = Math.floor(ms / 1000)
  if (sec >= 86400) return Math.floor(sec / 86400) + 'd ' + Math.floor((sec / 3600) % 24) + 'h'
  if (sec >= 3600) return Math.floor(sec / 3600) + 'h ' + Math.floor((sec / 60) % 60) + 'm'
  return sec < 60 ? sec + 's' : Math.floor(sec / 60) + 'm ' + (sec % 60) + 's'
}
export const status = (s) =>
  '<span class="state" style="--dot:' + colors[s] + '"><i></i>' + esc(states[s]) + '</span>'
export const prettyKind = (kind) => String(kind).replace(/([a-z])([A-Z])/g, '$1 $2')

// Keep the worker number visible when several agents share a long role.
export function fitName(ctx, name, width) {
  if (ctx.measureText(name).width <= width) return name
  const suffix = name.match(/ [0-9]{2,5}$/)?.[0] ?? ''
  const chars = Array.from(name.slice(0, name.length - suffix.length))
  while (chars.length && ctx.measureText(chars.join('') + '…' + suffix).width > width) chars.pop()
  return chars.join('') + '…' + suffix
}
