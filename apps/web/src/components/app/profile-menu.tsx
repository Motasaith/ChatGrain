"use client";

import { useClerk, useUser } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronUp,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Settings,
  UserRound,
} from "lucide-react";

type Identity = { name: string; email: string };

/**
 * The account menu at the foot of the sidebar.
 *
 * This was Clerk's own avatar button beside a name and a chevron that did
 * nothing: clicking the name, the part that looks clickable, opened nothing,
 * and the avatar opened Clerk's hosted panel, which is not ours to style or
 * trim. The whole row is now one button that opens our menu, and account
 * changes happen on our own page, which talks to Clerk underneath.
 */
export function ProfileMenu({
  identity,
  clerkEnabled,
}: {
  identity: Identity;
  clerkEnabled: boolean;
}) {
  // Clerk hooks only exist under a configured Clerk provider, so the dev-auth
  // build gets a version without them rather than a conditional hook call.
  return clerkEnabled ? (
    <ClerkProfileMenu identity={identity} />
  ) : (
    <ProfileMenuView identity={identity} />
  );
}

function ClerkProfileMenu({ identity }: { identity: Identity }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  return (
    <ProfileMenuView
      identity={{
        name: user?.fullName || identity.name,
        email: user?.primaryEmailAddress?.emailAddress || identity.email,
      }}
      imageUrl={user?.hasImage ? user.imageUrl : undefined}
      onSignOut={() => signOut({ redirectUrl: "/" })}
    />
  );
}

function ProfileMenuView({
  identity,
  imageUrl,
  onSignOut,
}: {
  identity: Identity;
  imageUrl?: string;
  onSignOut?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const initials =
    identity.name
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="profile-menu" ref={wrapper}>
      {open ? (
        <div className="profile-menu-panel" role="menu">
          <div className="profile-menu-head">
            <b>{identity.name}</b>
            <small>{identity.email}</small>
          </div>
          <Link href="/dashboard/account" role="menuitem" onClick={close}>
            <UserRound size={15} /> Account
          </Link>
          <Link href="/dashboard/settings" role="menuitem" onClick={close}>
            <Settings size={15} /> Workspace settings
          </Link>
          <Link href="/dashboard/billing" role="menuitem" onClick={close}>
            <CreditCard size={15} /> Plan and usage
          </Link>
          <Link href="/dashboard/docs" role="menuitem" onClick={close}>
            <BookOpen size={15} /> Help and guides
          </Link>
          {onSignOut ? (
            <button
              type="button"
              role="menuitem"
              className="profile-menu-signout"
              onClick={() => {
                close();
                onSignOut();
              }}
            >
              <LogOut size={15} /> Sign out
            </button>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        className="sidebar-profile"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="profile-avatar profile-avatar-image" src={imageUrl} alt="" />
        ) : (
          <span className="profile-avatar">{initials}</span>
        )}
        <span>
          <b>{identity.name}</b>
          <small>{identity.email}</small>
        </span>
        <ChevronUp size={14} className={open ? "" : "profile-chevron-closed"} />
      </button>
    </div>
  );
}

/**
 * The avatar menu in the public site's navbar, for a signed-in visitor.
 *
 * This was Clerk's <UserButton />, so the marketing pages opened Clerk's own
 * hosted account panel ("Secured by Clerk", "Development mode") while the
 * dashboard used ours. Same items as the dashboard menu, opening downward.
 * Rendered only inside <Show when="signed-in">, so Clerk is always present.
 */
export function SiteProfileMenu() {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;
  const name = user.fullName || user.username || "Your account";
  const email = user.primaryEmailAddress?.emailAddress || "";
  const initials =
    name
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";
  const close = () => setOpen(false);

  return (
    <div className="profile-menu site-profile-menu" ref={wrapper}>
      <button
        type="button"
        className="site-profile-button"
        aria-label="Account menu"
        title={name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {user.hasImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="profile-avatar profile-avatar-image" src={user.imageUrl} alt="" />
        ) : (
          <span className="profile-avatar">{initials}</span>
        )}
      </button>
      {open ? (
        <div className="profile-menu-panel" role="menu">
          <div className="profile-menu-head">
            <b>{name}</b>
            {email ? <small>{email}</small> : null}
          </div>
          <Link href="/dashboard" role="menuitem" onClick={close}>
            <LayoutDashboard size={15} /> Dashboard
          </Link>
          <Link href="/dashboard/account" role="menuitem" onClick={close}>
            <UserRound size={15} /> Account
          </Link>
          <Link href="/dashboard/billing" role="menuitem" onClick={close}>
            <CreditCard size={15} /> Plan and usage
          </Link>
          <button
            type="button"
            role="menuitem"
            className="profile-menu-signout"
            onClick={() => {
              close();
              void signOut({ redirectUrl: "/" });
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

type MoreLink = { href: string; label: string };

/**
 * The "More" tab of the phone navigation.
 *
 * The bottom bar has room for five tabs and the sidebar is hidden on phones,
 * so Tickets, Settings, the account and sign-out had no way in at all on a
 * phone. Everything that does not fit opens from here.
 */
export function MobileMoreMenu({
  links,
  clerkEnabled,
  active,
}: {
  links: MoreLink[];
  clerkEnabled: boolean;
  active: boolean;
}) {
  return clerkEnabled ? (
    <ClerkMobileMoreMenu links={links} active={active} />
  ) : (
    <MobileMoreView links={links} active={active} />
  );
}

function ClerkMobileMoreMenu({ links, active }: { links: MoreLink[]; active: boolean }) {
  const { signOut } = useClerk();
  return (
    <MobileMoreView
      links={links}
      active={active}
      onSignOut={() => signOut({ redirectUrl: "/" })}
    />
  );
}

function MobileMoreView({
  links,
  active,
  onSignOut,
}: {
  links: MoreLink[];
  active: boolean;
  onSignOut?: () => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        type="button"
        className={`mobile-more-button${active || open ? " active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal size={19} />
        <span>More</span>
      </button>
      {open ? (
        <div className="mobile-more-backdrop" onClick={() => setOpen(false)}>
          <div
            className="mobile-more-sheet"
            role="menu"
            onClick={(event) => event.stopPropagation()}
          >
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                role="menuitem"
                onClick={() => setOpen(false)}
              >
                {link.label}
              </Link>
            ))}
            {onSignOut ? (
              <button
                type="button"
                role="menuitem"
                className="profile-menu-signout"
                onClick={() => {
                  setOpen(false);
                  onSignOut();
                }}
              >
                <LogOut size={15} /> Sign out
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
