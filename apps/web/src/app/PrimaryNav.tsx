import { Link, useMatch } from "react-router";
import { Icon } from "../ui/Icon";
import type { IconName } from "../ui/iconPaths";
import { PlainList } from "../ui/PlainList";
import { type FeatureGroup, isServed } from "./availability";
import "./PrimaryNav.css";

interface NavItem {
  to: string;
  /** The addresses the item stands for; it is current on all of them. */
  match: { path: string; end: boolean };
  label: string;
  icon: IconName;
  /** The feature the item leads to; without it the item is always shown. */
  feature?: FeatureGroup;
}

const items: readonly NavItem[] = [
  { to: "/", match: { path: "/", end: true }, label: "People", icon: "users" },
  {
    to: "/insights",
    match: { path: "/insights", end: false },
    label: "Insights",
    icon: "insights",
    feature: "insights",
  },
  // The list of Settings on phones; beside it, wide screens open its first page. The devices
  // live there too (Settings › Devices).
  {
    to: "/settings",
    match: { path: "/settings", end: false },
    label: "Settings",
    icon: "settings",
  },
];

function PrimaryNavLink({ item }: { item: NavItem }) {
  const current = useMatch(item.match) !== null;
  return (
    <Link to={item.to} className="primary-nav__link" aria-current={current ? "page" : undefined}>
      <Icon name={item.icon} className="primary-nav__icon" />
      <span className="primary-nav__label">{item.label}</span>
    </Link>
  );
}

/**
 * The one navigation landmark: part of the header on wide screens, a bottom
 * tab bar within thumb reach on phones (same element, restyled — so focus
 * order and landmarks never differ between the two). The current item says so
 * to assistive technology (`aria-current="page"`), on every address below it.
 */
export function PrimaryNav() {
  return (
    <nav className="primary-nav" aria-label="Main">
      <PlainList className="primary-nav__list">
        {items
          .filter((item) => item.feature === undefined || isServed(item.feature))
          .map((item) => (
            <li key={item.to}>
              <PrimaryNavLink item={item} />
            </li>
          ))}
      </PlainList>
    </nav>
  );
}
