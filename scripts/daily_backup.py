"""Shared daily format. Validate large archives without extracting production data."""
import gzip
import hashlib
import os
from pathlib import Path
import re
import sys
import tarfile
import time
import zlib

from scripts.lumapos_10b import Halt, need

STAMP = r'[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}'
CHUNK = 1024 * 1024


def names(root, stamp):
    need(re.fullmatch(STAMP, stamp), 'Waktu backup tidak valid.')
    return (root/f'lumapos-db-{stamp}.sql.gz', root/f'lumapos-uploads-{stamp}.tar.gz',
            root/f'lumapos-{stamp}.sha256')


def safe_file(path):
    info = path.lstat()
    need(path.is_file() and not path.is_symlink() and info.st_uid in (0, os.geteuid())
         and not info.st_mode & 0o022, 'Periksa pemilik atau izin berkas backup.')


def checksum(path):
    digest = hashlib.sha256()
    with path.open('rb') as src:
        for block in iter(lambda: src.read(CHUNK), b''):
            digest.update(block)
    return digest.hexdigest()


def manifest_text(paths):
    return ''.join(f'{checksum(path)}  {path.name}\n' for path in paths)


def check_manifest(paths, stamp):
    manifest = names(paths[0].parent, stamp)[2]
    for path in paths:
        safe_file(path)
    if not manifest.exists() and not manifest.is_symlink():
        print('PERHATIAN. Tanpa berkas SHA-256. Pastikan sumber backup lama tepercaya.')
        return
    safe_file(manifest)
    need(manifest.stat().st_size < 1024 and manifest.read_bytes() == manifest_text(paths).encode(),
         'SHA-256 tidak cocok. Pilih salinan lain dan periksa sumbernya.')
    print('SHA-256 database dan unggahan cocok.')


def check_sql(header, footer):
    need(b'-- PostgreSQL database dump\n' in header, 'Format SQL bukan pg_dump.')
    need(b'-- PostgreSQL database dump complete\n' in footer, 'Dump SQL tidak lengkap.')


def members(archive):
    seen = set()
    for item in archive:
        name = item.name.rstrip('/')
        parts = name.split('/')
        need(parts[0] == 'uploads' and all(x not in ('', '.', '..') for x in parts)
             and name not in seen and not any(ord(c) < 32 or c == '\\' for c in name)
             and (item.isdir() or (item.isfile() and len(parts) > 1)) and not item.sparse
             and item.size >= 0, 'Struktur arsip unggahan tidak aman.')
        seen.add(name)
        if item.isfile():
            yield item, '/'.join(parts[1:])
    need(seen, 'Arsip unggahan kosong tanpa folder uploads.')


def check_end(stream, offset):
    need(stream.seek(offset) == offset and stream.read(1024) == bytes(1024),
         'Arsip unggahan terpotong.')
    for block in iter(lambda: stream.read(CHUNK), b''):
        need(not block.strip(b'\x00'), 'Ada data tambahan setelah akhir arsip.')


def validate(paths):
    with gzip.open(paths[0], 'rb') as src:
        header = footer = src.read(4096)
        for block in iter(lambda: src.read(CHUNK), b''):
            footer = (footer + block)[-4096:]
        check_sql(header, footer)
    # Sequential reads through the gzip trailer validate its CRC, even for an empty uploads folder.
    with gzip.open(paths[1], 'rb') as stream, tarfile.open(fileobj=stream, mode='r:') as archive:
        count = sum(1 for _ in members(archive))
        check_end(stream, archive.offset)
    print('Format dump dan arsip lulus. Jumlah file unggahan:', count)


def publish(stage, stamp):
    db, uploads, manifest = names(stage, stamp)
    validate((db, uploads))
    with manifest.open('x') as f:
        f.write(manifest_text((db, uploads)))
    # Hard links never replace an existing file. Publishing the DB last makes the pair visible.
    linked = []
    try:
        for source in (manifest, uploads, db):
            dest = stage.parent/source.name
            os.link(source, dest)
            linked.append(dest)
    except OSError:
        for path in reversed(linked):
            path.unlink()
        raise


def prune(root, stamp, days):
    need(days > 0, 'Retensi tidak valid.')
    cutoff = time.time() - days * 86400
    for path in root.iterdir():
        match = re.fullmatch(r'lumapos-db-(' + STAMP + r')\.sql\.gz', path.name)
        if not match or match[1] >= stamp:
            continue
        db, uploads, manifest = names(root, match[1])
        group = [db, uploads]
        if manifest.exists() or manifest.is_symlink():
            group.append(manifest)
        if all(not p.is_symlink() and p.is_file() and p.stat().st_size and p.stat().st_mtime < cutoff for p in group):
            for p in group:
                p.unlink()


if __name__ == '__main__':
    try:
        action, folder, timestamp, *args = sys.argv[1:]
        if action == 'publish':
            publish(Path(folder), timestamp)
        elif action == 'prune':
            prune(Path(folder), timestamp, int(args[0]))
        else:
            raise Halt('Perintah backup tidak dikenal.')
    except Halt as err:
        sys.exit(str(err))
    except (EOFError, OSError, ValueError, tarfile.TarError, zlib.error) as err:
        sys.exit('Periksa arsip dan ruang penyimpanan. ' + type(err).__name__)
