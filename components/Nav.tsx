"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { logout } from "@/app/actions";
import { ghost } from "./ui";
import Image from "next/image";

export default function Nav({ links, name }: { links: [string, string][]; name: string }) {
  const path = usePathname();
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-3">
        <Image src="/logo.png" alt="Logo" width={100} height={100} />
        <nav className="flex flex-wrap gap-1">
          {links.map(([href, label]) => (
            <Link key={href} href={href}
              className={`rounded-lg px-3 py-1.5 text-sm ${path === href ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-600 hover:bg-slate-100"}`}>
              {label}
            </Link>
          ))}
        </nav>
        <form action={logout} className="ml-auto flex items-center gap-3">
          <span className="text-sm text-slate-500">{name}</span>
          <button className={ghost}>Logout</button>
        </form>
      </div>
    </header>
  );
}
