import Image from "next/image";

import icon from "@/assets/budgetkompis.svg";

export function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <Image src={icon} width={36} height={36} unoptimized alt="" />
      <span className="text-xl font-semibold tracking-[-0.045em]">Budgetkompis</span>
    </div>
  );
}
