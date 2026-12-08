"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { TranslationPicker } from "@/components/translation-picker";

type Props = {
  currentValue: string;
  paramName?: "translation" | "parallel";
};

export function PassageVersionSelect({ currentValue, paramName = "translation" }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function onChange(value: string) {
    const next = new URLSearchParams(searchParams.toString());
    next.set(paramName, value);
    if (next.get("parallel") === next.get("translation")) next.delete("parallel");
    router.push(`${pathname}?${next.toString()}` as never);
  }

  return (
    <div className="passageVersionSelect">
      <TranslationPicker
        id={`passage-${paramName}`}
        label={paramName === "parallel" ? "Parallel Bible version" : "Bible version"}
        value={currentValue}
        onChange={onChange}
      />
    </div>
  );
}
