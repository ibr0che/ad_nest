import type { IconBaseProps, IconType } from 'react-icons';
import {
  TbActivity,
  TbAlertCircle,
  TbAlertOctagon,
  TbAlertTriangle,
  TbArrowLeft,
  TbArrowRight,
  TbArrowUp,
  TbArrowsExchange,
  TbBell,
  TbBolt,
  TbBriefcase,
  TbExternalLink,
  TbBuilding,
  TbBuildings,
  TbBuildingStore,
  TbBulb,
  TbCamera,
  TbCheck,
  TbChevronDown,
  TbChevronRight,
  TbChevronUp,
  TbCircleCheck,
  TbCircleDashed,
  TbClick,
  TbClipboardCheck,
  TbClipboardList,
  TbClock,
  TbCoins,
  TbCopy,
  TbCreditCard,
  TbDeviceDesktop,
  TbDeviceMobile,
  TbDeviceTv,
  TbFileText,
  TbHome,
  TbHourglass,
  TbInbox,
  TbInfoCircle,
  TbKey,
  TbListCheck,
  TbLoader2,
  TbLogout,
  TbMenu2,
  TbMessage,
  TbMoon,
  TbPalette,
  TbPlayerPause,
  TbPlug,
  TbRefresh,
  TbRobot,
  TbSettings,
  TbShieldCheck,
  TbShoppingBag,
  TbSparkles,
  TbSpeakerphone,
  TbSun,
  TbTemplate,
  TbTrendingUp,
  TbUser,
  TbUsers,
  TbWand,
  TbX,
  TbZoomCheck,
} from 'react-icons/tb';
import { cn } from '@/lib/utils';

/**
 * Every icon the app uses, from the Tabler set (outlines; the owner's choice, 2026-11-30).
 * The names are what each icon shows, so pages import from here and never from an icon
 * package. AdNest's own logo is not here: it is `BrandLogo` (components/BrandName.tsx).
 *
 * Each icon carries the `icon` class (index.css colours it), is 24 px unless a size class says
 * otherwise, and is hidden from screen readers unless it has a label of its own.
 */
export type AppIcon = (props: IconBaseProps) => React.JSX.Element;

function tabler(Base: IconType, name: string): AppIcon {
  function Icon({ className, size = 24, ...props }: IconBaseProps) {
    const labelled = Boolean(props['aria-label'] || props.title);
    return (
      <Base
        size={size}
        aria-hidden={labelled ? undefined : true}
        role={labelled ? 'img' : undefined}
        {...props}
        className={cn('icon', className)}
      />
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const ActivityIcon = tabler(TbActivity, 'ActivityIcon');
export const ArrowLeftIcon = tabler(TbArrowLeft, 'ArrowLeftIcon');
export const ArrowRightIcon = tabler(TbArrowRight, 'ArrowRightIcon');
export const ArrowUpIcon = tabler(TbArrowUp, 'ArrowUpIcon');
export const ArrowsExchangeIcon = tabler(TbArrowsExchange, 'ArrowsExchangeIcon');
export const BellIcon = tabler(TbBell, 'BellIcon');
export const BotIcon = tabler(TbRobot, 'BotIcon');
export const BriefcaseBusinessIcon = tabler(TbBriefcase, 'BriefcaseBusinessIcon');
export const Building2Icon = tabler(TbBuildings, 'Building2Icon');
export const BuildingIcon = tabler(TbBuilding, 'BuildingIcon');
export const CameraIcon = tabler(TbCamera, 'CameraIcon');
export const CheckIcon = tabler(TbCheck, 'CheckIcon');
export const ChevronDownIcon = tabler(TbChevronDown, 'ChevronDownIcon');
export const ChevronRightIcon = tabler(TbChevronRight, 'ChevronRightIcon');
export const ChevronUpIcon = tabler(TbChevronUp, 'ChevronUpIcon');
export const CircleAlertIcon = tabler(TbAlertCircle, 'CircleAlertIcon');
export const CircleCheckIcon = tabler(TbCircleCheck, 'CircleCheckIcon');
export const CircleDashed = tabler(TbCircleDashed, 'CircleDashed');
export const ClipboardCheckIcon = tabler(TbClipboardCheck, 'ClipboardCheckIcon');
export const ClipboardListIcon = tabler(TbClipboardList, 'ClipboardListIcon');
export const ClockIcon = tabler(TbClock, 'ClockIcon');
export const CoinsIcon = tabler(TbCoins, 'CoinsIcon');
export const CopyIcon = tabler(TbCopy, 'CopyIcon');
export const CreditCardIcon = tabler(TbCreditCard, 'CreditCardIcon');
export const ExternalLinkIcon = tabler(TbExternalLink, 'ExternalLinkIcon');
export const HomeIcon = tabler(TbHome, 'HomeIcon');
export const InboxIcon = tabler(TbInbox, 'InboxIcon');
export const InfoIcon = tabler(TbInfoCircle, 'InfoIcon');
export const KeyIcon = tabler(TbKey, 'KeyIcon');
export const LayoutTemplateIcon = tabler(TbTemplate, 'LayoutTemplateIcon');
export const LightbulbIcon = tabler(TbBulb, 'LightbulbIcon');
export const ListChecksIcon = tabler(TbListCheck, 'ListChecksIcon');
export const Loader2Icon = tabler(TbLoader2, 'Loader2Icon');
export const LogOutIcon = tabler(TbLogout, 'LogOutIcon');
export const MenuIcon = tabler(TbMenu2, 'MenuIcon');
export const MegaphoneIcon = tabler(TbSpeakerphone, 'MegaphoneIcon');
export const MessageSquareTextIcon = tabler(TbMessage, 'MessageSquareTextIcon');
export const MonitorIcon = tabler(TbDeviceDesktop, 'MonitorIcon');
export const MoonIcon = tabler(TbMoon, 'MoonIcon');
export const MousePointerClick = tabler(TbClick, 'MousePointerClick');
export const OctagonXIcon = tabler(TbAlertOctagon, 'OctagonXIcon');
export const PaletteIcon = tabler(TbPalette, 'PaletteIcon');
export const PauseCircleIcon = tabler(TbPlayerPause, 'PauseCircleIcon');
export const PlugIcon = tabler(TbPlug, 'PlugIcon');
export const RefreshCwIcon = tabler(TbRefresh, 'RefreshCwIcon');
export const ScrollTextIcon = tabler(TbFileText, 'ScrollTextIcon');
export const SearchCheckIcon = tabler(TbZoomCheck, 'SearchCheckIcon');
export const SettingsIcon = tabler(TbSettings, 'SettingsIcon');
export const ShieldCheckIcon = tabler(TbShieldCheck, 'ShieldCheckIcon');
export const ShoppingBagIcon = tabler(TbShoppingBag, 'ShoppingBagIcon');
export const SmartphoneIcon = tabler(TbDeviceMobile, 'SmartphoneIcon');
export const SparklesIcon = tabler(TbSparkles, 'SparklesIcon');
export const StoreIcon = tabler(TbBuildingStore, 'StoreIcon');
export const SunIcon = tabler(TbSun, 'SunIcon');
export const TimerIcon = tabler(TbHourglass, 'TimerIcon');
export const TrendingUp = tabler(TbTrendingUp, 'TrendingUp');
export const TriangleAlertIcon = tabler(TbAlertTriangle, 'TriangleAlertIcon');
export const TvIcon = tabler(TbDeviceTv, 'TvIcon');
export const UserRoundIcon = tabler(TbUser, 'UserRoundIcon');
export const UsersIcon = tabler(TbUsers, 'UsersIcon');
export const WandSparklesIcon = tabler(TbWand, 'WandSparklesIcon');
export const XIcon = tabler(TbX, 'XIcon');
export const Zap = tabler(TbBolt, 'Zap');

// The same icons under the shorter names some files use.
export const ChevronDown = ChevronDownIcon;
export const CircleAlert = CircleAlertIcon;
export const CircleCheck = CircleCheckIcon;
export const ClipboardList = ClipboardListIcon;
export const ListChecks = ListChecksIcon;
export const LoaderCircleIcon = Loader2Icon;
export const Plug = PlugIcon;
export const Sparkles = SparklesIcon;
export const TriangleAlert = TriangleAlertIcon;
