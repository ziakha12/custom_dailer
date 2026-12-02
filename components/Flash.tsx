import type { SP } from "@/lib/filters";

export default function Flash({ sp }: { sp: SP }) {
  return (
    <>
      {typeof sp.ok === "string" && <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-700">{sp.ok}</p>}
      {typeof sp.error === "string" && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
    </>
  );
}
