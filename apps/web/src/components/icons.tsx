import type { IconBaseProps, IconType } from 'react-icons';
import {
  PiArrowLeftBold,
  PiArrowRightBold,
  PiArrowSquareOutBold,
  PiArrowUpBold,
  PiArrowsClockwiseBold,
  PiArrowsLeftRightDuotone,
  PiBellDuotone,
  PiBriefcaseDuotone,
  PiBuildingDuotone,
  PiBuildingsDuotone,
  PiCameraDuotone,
  PiCaretDownBold,
  PiCaretRightBold,
  PiCaretUpBold,
  PiChatCircleTextDuotone,
  PiCheckBold,
  PiCheckCircleDuotone,
  PiCircleDashedDuotone,
  PiCircleNotchBold,
  PiClipboardTextDuotone,
  PiClockDuotone,
  PiCoinsDuotone,
  PiCopyDuotone,
  PiCreditCardDuotone,
  PiCursorClickDuotone,
  PiDeviceMobileDuotone,
  PiDotsThreeBold,
  PiFolderDuotone,
  PiHourglassDuotone,
  PiHouseDuotone,
  PiInfoDuotone,
  PiKeyDuotone,
  PiLayoutDuotone,
  PiLightbulbDuotone,
  PiLightningDuotone,
  PiListBold,
  PiListChecksDuotone,
  PiMagicWandDuotone,
  PiMagnifyingGlassDuotone,
  PiMegaphoneSimpleDuotone,
  PiMonitorDuotone,
  PiMonitorPlayDuotone,
  PiMoonStarsDuotone,
  PiPaletteDuotone,
  PiPauseCircleDuotone,
  PiPlugsConnectedDuotone,
  PiPlusBold,
  PiSidebarSimpleBold,
  PiPowerBold,
  PiPulseDuotone,
  PiRobotDuotone,
  PiScrollDuotone,
  PiShieldCheckDuotone,
  PiShoppingBagDuotone,
  PiSlidersHorizontalBold,
  PiSparkleDuotone,
  PiStorefrontDuotone,
  PiSunDuotone,
  PiTrayDuotone,
  PiTrendUpDuotone,
  PiUserCircleDuotone,
  PiUsersThreeDuotone,
  PiWarningCircleDuotone,
  PiWarningDuotone,
  PiWarningOctagonDuotone,
  PiXBold,
} from 'react-icons/pi';
import { cn } from '@/lib/utils';

/**
 * Every icon the app uses, from the Phosphor set: two-tone fills for things, bold outlines
 * for controls such as arrows and crosses (the owner's choice, 2026-12-12). The names are
 * what each icon shows, so pages import from here and never from an icon package. AdNest's
 * own logo is not here: it is `BrandLogo` (components/BrandName.tsx).
 *
 * Each icon carries the `icon` class and, for a thing, the tone of its subject; index.css
 * ("ICONS") says which subject has which colour. It is 24 px unless a size class says
 * otherwise, and is hidden from screen readers unless it has a label of its own.
 */
export type AppIcon = (props: IconBaseProps) => React.JSX.Element;

type Tone = 'sky' | 'coral' | 'sun' | 'leaf' | 'grape' | 'aqua';

function phosphor(Base: IconType, name: string, tone?: Tone, ownClass?: string): AppIcon {
  function Icon({ className, size = 24, ...props }: IconBaseProps) {
    const labelled = Boolean(props['aria-label'] || props.title);
    return (
      <Base
        size={size}
        aria-hidden={labelled ? undefined : true}
        role={labelled ? 'img' : undefined}
        data-tone={tone}
        {...props}
        className={cn('icon', ownClass, className)}
      />
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const ActivityIcon = phosphor(PiPulseDuotone, 'ActivityIcon', 'leaf');
export const ArrowLeftIcon = phosphor(PiArrowLeftBold, 'ArrowLeftIcon');
export const ArrowRightIcon = phosphor(PiArrowRightBold, 'ArrowRightIcon');
export const ArrowUpIcon = phosphor(PiArrowUpBold, 'ArrowUpIcon');
export const ArrowsExchangeIcon = phosphor(PiArrowsLeftRightDuotone, 'ArrowsExchangeIcon', 'aqua');
export const BellIcon = phosphor(PiBellDuotone, 'BellIcon', 'sun');
export const BotIcon = phosphor(PiRobotDuotone, 'BotIcon', 'grape');
export const BriefcaseBusinessIcon = phosphor(PiBriefcaseDuotone, 'BriefcaseBusinessIcon', 'sun');
export const Building2Icon = phosphor(PiBuildingsDuotone, 'Building2Icon', 'sky');
export const BuildingIcon = phosphor(PiBuildingDuotone, 'BuildingIcon', 'sky');
export const CameraIcon = phosphor(PiCameraDuotone, 'CameraIcon', 'coral');
export const CheckIcon = phosphor(PiCheckBold, 'CheckIcon');
export const ChevronDownIcon = phosphor(PiCaretDownBold, 'ChevronDownIcon');
export const ChevronRightIcon = phosphor(PiCaretRightBold, 'ChevronRightIcon');
export const ChevronUpIcon = phosphor(PiCaretUpBold, 'ChevronUpIcon');
export const CircleAlertIcon = phosphor(PiWarningCircleDuotone, 'CircleAlertIcon', 'sun');
export const CircleCheckIcon = phosphor(PiCheckCircleDuotone, 'CircleCheckIcon', 'leaf');
export const CircleDashed = phosphor(PiCircleDashedDuotone, 'CircleDashed');
export const ClipboardCheckIcon = phosphor(PiClipboardTextDuotone, 'ClipboardCheckIcon', 'leaf');
export const ClipboardListIcon = phosphor(PiClipboardTextDuotone, 'ClipboardListIcon', 'sky');
export const ClockIcon = phosphor(PiClockDuotone, 'ClockIcon', 'sun');
export const CoinsIcon = phosphor(PiCoinsDuotone, 'CoinsIcon', 'sun');
export const CopyIcon = phosphor(PiCopyDuotone, 'CopyIcon', 'sky');
export const CreditCardIcon = phosphor(PiCreditCardDuotone, 'CreditCardIcon', 'sun');
export const ExternalLinkIcon = phosphor(PiArrowSquareOutBold, 'ExternalLinkIcon');
export const FolderIcon = phosphor(PiFolderDuotone, 'FolderIcon', 'sun');
export const HomeIcon = phosphor(PiHouseDuotone, 'HomeIcon', 'sky');
export const InboxIcon = phosphor(PiTrayDuotone, 'InboxIcon', 'sky');
export const InfoIcon = phosphor(PiInfoDuotone, 'InfoIcon', 'sky');
export const KeyIcon = phosphor(PiKeyDuotone, 'KeyIcon', 'sun');
export const LayoutTemplateIcon = phosphor(PiLayoutDuotone, 'LayoutTemplateIcon', 'aqua');
export const LightbulbIcon = phosphor(PiLightbulbDuotone, 'LightbulbIcon', 'sun');
export const ListChecksIcon = phosphor(PiListChecksDuotone, 'ListChecksIcon', 'leaf');
export const Loader2Icon = phosphor(PiCircleNotchBold, 'Loader2Icon');
export const LogOutIcon = phosphor(PiPowerBold, 'LogOutIcon');
export const MenuIcon = phosphor(PiListBold, 'MenuIcon');
// Phosphor draws it opening to the left; mirrored so it opens to the right (the owner's choice).
export const MegaphoneIcon = phosphor(
  PiMegaphoneSimpleDuotone,
  'MegaphoneIcon',
  'coral',
  '-scale-x-100',
);
export const MessageSquareTextIcon = phosphor(
  PiChatCircleTextDuotone,
  'MessageSquareTextIcon',
  'grape',
);
export const MonitorIcon = phosphor(PiMonitorDuotone, 'MonitorIcon', 'sky');
export const MoonIcon = phosphor(PiMoonStarsDuotone, 'MoonIcon', 'grape');
export const MousePointerClick = phosphor(PiCursorClickDuotone, 'MousePointerClick', 'sky');
export const MoreIcon = phosphor(PiDotsThreeBold, 'MoreIcon');
export const OctagonXIcon = phosphor(PiWarningOctagonDuotone, 'OctagonXIcon');
export const PaletteIcon = phosphor(PiPaletteDuotone, 'PaletteIcon', 'coral');
export const PauseCircleIcon = phosphor(PiPauseCircleDuotone, 'PauseCircleIcon', 'sun');
export const PlugIcon = phosphor(PiPlugsConnectedDuotone, 'PlugIcon', 'aqua');
export const PlusIcon = phosphor(PiPlusBold, 'PlusIcon');
export const SidebarIcon = phosphor(PiSidebarSimpleBold, 'SidebarIcon');
export const RefreshCwIcon = phosphor(PiArrowsClockwiseBold, 'RefreshCwIcon');
export const ScrollTextIcon = phosphor(PiScrollDuotone, 'ScrollTextIcon', 'sky');
export const SearchCheckIcon = phosphor(PiMagnifyingGlassDuotone, 'SearchCheckIcon', 'aqua');
export const SettingsIcon = phosphor(PiSlidersHorizontalBold, 'SettingsIcon', 'sky');
export const ShieldCheckIcon = phosphor(PiShieldCheckDuotone, 'ShieldCheckIcon', 'leaf');
export const ShoppingBagIcon = phosphor(PiShoppingBagDuotone, 'ShoppingBagIcon', 'aqua');
export const SmartphoneIcon = phosphor(PiDeviceMobileDuotone, 'SmartphoneIcon', 'grape');
export const SparklesIcon = phosphor(PiSparkleDuotone, 'SparklesIcon', 'grape');
export const StoreIcon = phosphor(PiStorefrontDuotone, 'StoreIcon', 'aqua');
export const SunIcon = phosphor(PiSunDuotone, 'SunIcon', 'sun');
export const TimerIcon = phosphor(PiHourglassDuotone, 'TimerIcon', 'sun');
export const TrendingUp = phosphor(PiTrendUpDuotone, 'TrendingUp', 'leaf');
export const TriangleAlertIcon = phosphor(PiWarningDuotone, 'TriangleAlertIcon', 'sun');
export const TvIcon = phosphor(PiMonitorPlayDuotone, 'TvIcon', 'coral');
export const UserRoundIcon = phosphor(PiUserCircleDuotone, 'UserRoundIcon', 'sky');
export const UsersIcon = phosphor(PiUsersThreeDuotone, 'UsersIcon', 'sky');
export const WandSparklesIcon = phosphor(PiMagicWandDuotone, 'WandSparklesIcon', 'grape');
export const XIcon = phosphor(PiXBold, 'XIcon');
export const Zap = phosphor(PiLightningDuotone, 'Zap', 'sun');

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
