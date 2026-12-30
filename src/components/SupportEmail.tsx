import { Mail } from "lucide-react";

const address = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() ?? "";
export const hasSupportEmail = /^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address);

export function SupportEmail({ topic, className = "" }: { topic: string; className?: string }) {
  if (!hasSupportEmail) return null;
  return (
    <a
      href={`mailto:${address}?subject=${encodeURIComponent("LumaPOS - " + topic)}`}
      className={`inline-flex min-h-11 max-w-full items-center gap-2 font-semibold hover:underline ${className}`}
    >
      <Mail size={17} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
      <span className="[overflow-wrap:anywhere]">
        <span className="sr-only">Hubungi pengelola melalui email </span>
        {address}
      </span>
    </a>
  );
}
