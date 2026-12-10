"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from "react";

import { DisplayPreferencesMenu } from "@/components/display-preferences-menu";
import { useQuickJump } from "@/components/quick-jump-palette";
import { useAuthStatus } from "@/hooks/use-auth-status";

const TOOL_ROUTES = [
  { href: "/search", label: "Search" },
  { href: "/compare", label: "Compare" },
  { href: "/word-lens", label: "Interlinear" },
  { href: "/word-analytics", label: "Lexicon" },
  { href: "/memorize", label: "Memorize" }
] as const;

export function Nav() {
  const { open: openQuickJump } = useQuickJump();
  const { status } = useAuthStatus();
  const pathname = usePathname();
  const isAuthenticated = status === "authenticated";
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (target && toolsMenuRef.current?.contains(target)) {
        return;
      }
      if (target && accountMenuRef.current?.contains(target)) {
        return;
      }
      if (target && mobileMenuRef.current?.contains(target)) {
        return;
      }
      setToolsMenuOpen(false);
      setAccountMenuOpen(false);
      setMobileMenuOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setToolsMenuOpen(false);
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    setToolsMenuOpen(false);
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
  }, [pathname]);

  const studyHref = pathname === "/study" ? "/study?new=1" : "/study";

  function isRouteActive(route: string) {
    if (route === "/study") {
      return pathname === "/study";
    }
    return pathname === route || pathname.startsWith(`${route}/`);
  }

  function navLinkClass(route: string) {
    return `navRouteLink${isRouteActive(route) ? " navRouteLinkActive" : ""}`;
  }

  const isToolsActive = TOOL_ROUTES.some((tool) => isRouteActive(tool.href));

  function triggerNewStudyIfOnStudy(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (pathname !== "/study") {
      return;
    }
    event.preventDefault();
    window.dispatchEvent(new CustomEvent("study:new"));
  }

  return (
    <nav className="nav">
      <Link href="/" className="brand">
        <span className="brandText">{"\u2020"} ShepherdStudy</span>
      </Link>
      <div className="navLinks">
        <Link href="/read" className={navLinkClass("/read")}>Read</Link>
        <Link
          href={studyHref}
          className={navLinkClass("/study")}
          onClick={triggerNewStudyIfOnStudy}
        >
          Study
        </Link>
        <Link href="/explore" className={navLinkClass("/explore")}>
          Explore
        </Link>
        <div className="navToolsMenu" ref={toolsMenuRef}>
          <button
            type="button"
            className={`navToolsButton${isToolsActive ? " navRouteLinkActive" : ""}`}
            onClick={() => {
              setToolsMenuOpen((current) => !current);
              setAccountMenuOpen(false);
              setMobileMenuOpen(false);
            }}
            aria-expanded={toolsMenuOpen}
            aria-haspopup="menu"
          >
            <span>Tools</span>
            <span className="navChevron" aria-hidden="true">{"\u25be"}</span>
          </button>
          {toolsMenuOpen ? (
            <div className="navToolsDropdown" role="menu">
              {TOOL_ROUTES.map((tool) => (
                <Link
                  key={tool.href}
                  href={tool.href}
                  className={navLinkClass(tool.href)}
                  onClick={() => setToolsMenuOpen(false)}
                  role="menuitem"
                >
                  {tool.label}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="navReadingTools">
        <button
          type="button"
          className="navJumpButton"
          aria-label="Quick jump (Ctrl+K or /)"
          onClick={openQuickJump}
        >
          <svg
            className="navJumpIcon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.65" y2="16.65" />
          </svg>
          <span className="navJumpLabel">Search or jump…</span>
          <span className="navJumpLabelCompact">Search…</span>
          <kbd className="navJumpShortcut" aria-hidden="true">/</kbd>
        </button>
        <div className="navDesktopDisplay"><DisplayPreferencesMenu /></div>
        <div className="navDesktopAccount">
          {isAuthenticated ? (
            <div className="navAccountMenu" ref={accountMenuRef}>
              <button
                type="button"
                className="navAccountButton"
                onClick={() => {
                  setAccountMenuOpen((current) => !current);
                  setToolsMenuOpen(false);
                  setMobileMenuOpen(false);
                }}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
              >
                Account
              </button>
              {accountMenuOpen ? (
                <div className="navAccountDropdown" role="menu">
                  <Link href="/account" onClick={() => setAccountMenuOpen(false)} role="menuitem">
                    Settings
                  </Link>
                  <button
                    type="button"
                    className="navAccountSignout"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      void signOut({ callbackUrl: "/" });
                    }}
                  >
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <Link href="/login" className="navSignInLink">Sign in</Link>
          )}
        </div>
      </div>
      <div className="navMobileMenu" ref={mobileMenuRef}>
        <button
          type="button"
          className="navMobileToggle"
          onClick={() => {
            setMobileMenuOpen((current) => !current);
            setToolsMenuOpen(false);
            setAccountMenuOpen(false);
          }}
          aria-expanded={mobileMenuOpen}
          aria-haspopup="menu"
        >
          Menu
        </button>
        {mobileMenuOpen ? (
          <div className="navMobileDropdown" role="menu">
            <DisplayPreferencesMenu />
            <Link href="/read" className={navLinkClass("/read")} role="menuitem">Read</Link>
            <Link
              href={studyHref}
              className={navLinkClass("/study")}
              onClick={triggerNewStudyIfOnStudy}
              role="menuitem"
            >
              Study
            </Link>
            <Link href="/explore" className={navLinkClass("/explore")} role="menuitem">
              Explore
            </Link>
            {TOOL_ROUTES.map((tool) => (
              <Link
                key={tool.href}
                href={tool.href}
                className={navLinkClass(tool.href)}
                role="menuitem"
              >
                {tool.label}
              </Link>
            ))}
            {isAuthenticated ? (
              <>
                <Link href="/account" role="menuitem">
                  Settings
                </Link>
                <button
                  type="button"
                  className="navAccountSignout"
                  role="menuitem"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void signOut({ callbackUrl: "/" });
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link href="/login" role="menuitem">
                Sign in
              </Link>
            )}
          </div>
        ) : null}
      </div>
    </nav>
  );
}
