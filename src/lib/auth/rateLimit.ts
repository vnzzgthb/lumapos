import net from "net";

const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 25;

interface Bucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, Bucket>();

function normalizeValidIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  // Lepas tanda kurung IPv6 dengan port, mis. "[2001:db8::1]:443"
  const bracketed = candidate.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) {
    candidate = bracketed[1];
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(candidate)) {
    // Lepas port pada IPv4, mis. "1.2.3.4:56789"
    candidate = candidate.slice(0, candidate.lastIndexOf(":"));
  }
  if (candidate.startsWith("::ffff:")) {
    const v4 = candidate.slice(7);
    if (net.isIP(v4) === 4) candidate = v4;
  }
  return net.isIP(candidate) ? candidate : null;
}

export function extractClientIp(request: Request): string | null {
  // Prioritaskan header proxy tepercaya (Cloudflare / Traefik X-Real-Ip),
  // lalu ambil entri paling kanan yang valid di X-Forwarded-For (anti spoofing kiri & anti crash INET)
  const cfIp = normalizeValidIp(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const realIp = normalizeValidIp(request.headers.get("x-real-ip"));
  if (realIp) return realIp;

  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",");
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const valid = normalizeValidIp(parts[i]);
      if (valid) return valid;
    }
  }
  // Tanpa header proxy valid, jangan memakai bucket bersama "127.0.0.1" (anti-DoS lintas klien).
  // Rate limiter melewatkan IP null; perlindungan brute-force tetap oleh lockout per-akun di DB.
  return null;
}

export function checkLoginRateLimit(ip: string | null): {
  allowed: boolean;
  retryAfterSec: number;
} {
  if (!ip) {
    return { allowed: true, retryAfterSec: 0 };
  }
  const now = Date.now();
  if (ipBuckets.size > 5000) {
    for (const [key, b] of ipBuckets.entries()) {
      if (b.resetAt <= now) ipBuckets.delete(key);
    }
  }

  const existing = ipBuckets.get(ip);
  if (!existing || existing.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}
