"""Read an explicit project-relative reference for the Kanban preview."""

import os
import re
import stat
from pathlib import Path


TEXT_TYPES = {
    ".md", ".txt", ".py", ".js", ".jsx", ".ts", ".tsx", ".svelte", ".vue",
    ".css", ".html", ".php", ".go", ".rs", ".java", ".kt", ".swift", ".rb",
    ".c", ".h", ".cpp", ".cs", ".sql", ".json", ".yaml", ".yml", ".toml",
    ".sh", ".dart", ".liquid", ".xml", ".scss", ".mjs", ".cjs", ".graphql",
}
MAX_BYTES = 1024 * 1024
SENSITIVE = re.compile(r"secret|credential|password|private[-_ ]?key|token|api[-_ ]?key", re.I)


def preview(root, reference):
    match = re.fullmatch(r"([^:\r\n]+)(?::([1-9][0-9]{0,8}))?", reference)
    if not match:
        raise ValueError("Referensi file tidak valid.")
    path = Path(match[1])
    if path.is_absolute() or ".." in path.parts or "\\" in match[1]:
        raise ValueError("Gunakan jalur relatif di dalam proyek.")
    if any(part.startswith(".") or SENSITIVE.search(part) for part in path.parts):
        raise ValueError("Jalur ini tidak dapat ditampilkan.")
    if path.suffix.lower() not in TEXT_TYPES:
        raise ValueError("Jenis file tidak didukung.")

    # Open each component relative to its parent without following symlinks.
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open(root, flags)
    try:
        for part in path.parts[:-1]:
            child = os.open(part, flags, dir_fd=parent)
            os.close(parent)
            parent = child
        handle = os.open(path.name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=parent)
    finally:
        os.close(parent)
    with os.fdopen(handle, "rb") as stream:
        if not stat.S_ISREG(os.fstat(handle).st_mode):
            raise ValueError("Hanya file biasa yang dapat ditampilkan.")
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("Ukuran file melebihi 1 MiB.")
    if b"\0" in data:
        raise ValueError("File biner tidak dapat ditampilkan.")
    try:
        lines = data.decode("utf-8-sig").split("\n")
    except UnicodeDecodeError:
        raise ValueError("File bukan teks UTF-8.") from None
    line = int(match[2]) if match[2] else None
    if line and line > len(lines):
        raise ValueError("Nomor baris tidak ditemukan.")
    return {"path": str(Path(root) / path), "line": line, "lines": lines}
