"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/actions";
import { LogoutIcon } from "./Icons";
import ThemeToggle from "./ThemeToggle";
import  Logo  from "@/public/logo.png";
import Image from "next/image";

/** Top bar for agents */
export default function Nav({ links, name }: { links: [string, string][]; name: string }) {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2.5">
        <span className="mr-3 flex items-center gap-2.5 font-bold tracking-tight"><Image src={Logo} alt="Logo" width={100} height={100} /></span>
        <nav className="flex flex-wrap gap-1">
          {links.map(([href, label]) => (
            <Link key={href} href={href}
              className={`rounded-xl px-3.5 py-1.5 text-sm font-medium transition ${path === href ? "bg-accent-soft text-accent-text" : "text-muted hover:bg-surface-2 hover:text-fg"}`}>
              {label}
            </Link>
          ))}
        </nav>
        <form action={logout} className="ml-auto flex items-center gap-2">
          <span className="hidden text-sm text-muted sm:block">{name}</span>
          <ThemeToggle />
          <button aria-label="Logout" title="Logout" className="flex h-9 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm font-medium text-muted transition hover:bg-surface-2 hover:text-fg">
            <LogoutIcon className="h-4 w-4" /><span className="hidden sm:inline">Logout</span>
          </button>
        </form>
      </div>
    </header>
  );
}
