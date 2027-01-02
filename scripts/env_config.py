"""Read the public template. Never copy values into an existing installation."""
import re
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parents[1] / '.env.example'
ASSIGNMENT = re.compile(r'^\s*(?:#\s*)?(?:export\s+)?([A-Z][A-Z_0-9]*)\s*=')


def template_keys():
    group = ''
    for line in TEMPLATE.read_text(encoding='utf-8').splitlines():
        if line.startswith('# ['):
            group = line
        match = ASSIGNMENT.match(line)
        if match:
            yield group, match[1]


def supplement(original):
    """Append inactive entries only, preserving the original bytes and line endings."""
    present = {m[1] for line in original.decode('utf-8-sig').splitlines()
               if (m := ASSIGNMENT.match(line))}
    lines, missing = [], []
    heading = None
    for group, name in template_keys():
        if name in present:
            continue
        if heading != group:
            lines.extend(['', group])
            heading = group
        lines.append('# ' + name + '=')
        missing.append(name)
    if not missing:
        return original, []
    newline = b'\r\n' if b'\r\n' in original else b'\n'
    note = '# Opsi tambahan dari .env.example. Isi lalu hapus # hanya untuk fitur yang digunakan.'
    extra = ['', note, *lines, '']
    return original + newline.join(s.encode('utf-8') for s in extra), missing


def changed_settings(target, live):
    tracked = [name for _, name in template_keys()
               if name.startswith(('BILLING_', 'LUMAPOS_BILLING_')) or name in
               ('AUTH_MFA_KEY', 'PLATFORM_SECURITY_EMAIL', 'NEXT_PUBLIC_SUPPORT_EMAIL', 'NEXT_PUBLIC_SITE_URL')]
    changes = [name for name in tracked if (target.get(name) or '') != (live.get(name) or '')]
    # Explicitly setting an empty private number disables the legacy fallback.
    for name in ('ADMIN_WHATSAPP', 'NEXT_PUBLIC_ADMIN_WHATSAPP'):
        if target.get(name) != live.get(name):
            changes.append(name)
    return changes


def payment_report(env):
    """Local configuration checks only. No value, including a malformed one, is printed."""
    errors = []
    def value(name):
        return (env.get(name) or '').strip()

    for prefix, title, extra in [
        ('BILLING_MIDTRANS_', 'Langganan', ['BILLING_PUBLIC_URL']),
    ]:
        required = [prefix + suffix for suffix in ('MODE','MERCHANT_ID','SERVER_KEY')] + extra
        signature = prefix + 'SIGNATURE_SECRET_KEY'
        if not any(value(k) for k in [*required, signature]):
            print(title, '· Midtrans tidak dikonfigurasi.')
            continue
        missing = [k for k in required if not value(k)]
        if missing:
            errors.append(title + ' · Lengkapi ' + ', '.join(missing))
        mode, key = value(prefix+'MODE'), value(prefix+'SERVER_KEY')
        if mode and (mode not in ('sandbox','production') or
                     (key and key.startswith('SB-') != (mode == 'sandbox'))):
            errors.append(title + ' · Periksa mode dan lingkungan Server Key.')
        if 'mid-client-' in key.lower():
            errors.append('Gunakan Server Key, bukan Client Key, untuk langganan.')
        if mode == 'sandbox':
            print(title, '· Sandbox hanya untuk aplikasi dan database uji terpisah.')
        if not value(signature):
            print(title, '· Mode lama memakai Server Key untuk callback. Untuk key baru isi', signature)
        else:
            print(title, '· Kunci callback terisi.')
    origin = value('BILLING_PUBLIC_URL').rstrip('/')
    if origin and (not re.fullmatch(r'https://[a-zA-Z0-9.-]+(?::[0-9]+)?', origin)
                   or origin != value('NEXT_PUBLIC_SITE_URL').rstrip('/')):
        errors.append('Samakan BILLING_PUBLIC_URL dan NEXT_PUBLIC_SITE_URL dengan origin HTTPS situs.')
    worker = value('LUMAPOS_BILLING_WORKER') or 'false'
    if worker not in ('true','false'):
        errors.append('LUMAPOS_BILLING_WORKER harus true atau false.')
    sender = value('BILLING_EMAIL_FROM')
    mail = value('BILLING_RESEND_KEY')
    if sender or mail:
        if not mail:
            errors.append('Lengkapi BILLING_RESEND_KEY.')
        if not re.fullmatch(r'(?:[^<>\r\n]+<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)', sender):
            errors.append('Periksa BILLING_EMAIL_FROM.')
    if not (mail and sender and worker == 'true' and origin and not errors):
        print('Pendaftaran mandiri memerlukan Midtrans langganan, Resend dan penjadwal aktif.')
    else:
        print('Pengaturan pendaftaran terisi. Uji OTP dan callback sebelum membuka pendaftaran.')
    return errors
