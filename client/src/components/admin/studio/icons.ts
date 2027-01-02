/** Iconos de los módulos de Elephant Studio (el nombre lo declara cada módulo en shared/studio/modules.ts). */
import {
  AlignLeft, Code, Columns2, Film, Heading, HelpCircle, Image as ImageIcon, Images, LayoutGrid, LayoutTemplate, Mail, Megaphone, Minus,
  MousePointerClick, ShoppingBag, MessageSquareQuote, Square, SplitSquareHorizontal, BellRing, Timer, Podcast, PanelTop, Milestone, Table2, Calculator, GalleryHorizontalEnd, PanelsTopLeft, LayoutDashboard, ClipboardList, BadgeEuro, BarChart3, Award, Columns3, Newspaper, AppWindow, CalendarDays, Star, MoveVertical, MapPin, RectangleEllipsis, ChevronsUpDown, Link2, type LucideIcon,
} from "lucide-react";

export const MODULE_ICONS: Record<string, LucideIcon> = {
  heading: Heading, text: AlignLeft, image: ImageIcon, button: MousePointerClick, video: Film, separator: Minus, hero: LayoutTemplate,
  columns: Columns2, cta: Megaphone, form: Mail, gallery: Images, features: LayoutGrid, testimonials: MessageSquareQuote, faq: HelpCircle,
  products: ShoppingBag, slideshow: PanelsTopLeft, carousel: GalleryHorizontalEnd, cards: LayoutDashboard, "form-builder": ClipboardList, pricing: BadgeEuro, stats: BarChart3, logos: Award, section: Columns3, blog: Newspaper, modal: AppWindow, calendar: CalendarDays,
  "before-after": SplitSquareHorizontal, announcement: BellRing, countdown: Timer, podcast: Podcast, tabs: PanelTop, timeline: Milestone, comparison: Table2, quote: Calculator,
  icon: Star, spacer: MoveVertical, breadcrumbs: Milestone, "button-group": RectangleEllipsis, accordion: ChevronsUpDown,
  map: MapPin, html: Code, global: Link2,
};

export const moduleIcon = (name: string | undefined): LucideIcon => (name && MODULE_ICONS[name]) || Square;
