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

    if os.name == "nt":
        data = read_windows(Path(root) / path)
    else:
        data = read_posix(root, path)
    if len(data) > MAX_BYTES:
        raise ValueError("Ukuran file melebihi 1 MiB.")
    if b"\0" in data:
        raise ValueError("File biner tidak dapat ditampilkan.")
    try:
        lines = data.decode("utf-8-sig").replace("\r\n", "\n").split("\n")
    except UnicodeDecodeError:
        raise ValueError("File bukan teks UTF-8.") from None
    line = int(match[2]) if match[2] else None
    if line and line > len(lines):
        raise ValueError("Nomor baris tidak ditemukan.")
    return {"path": str(Path(root) / path), "line": line, "lines": lines}


def read_posix(root, path):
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
        return stream.read(MAX_BYTES + 1)


def read_windows(path):
    import ctypes
    import msvcrt
    from ctypes import wintypes

    if not path.is_absolute() or path.is_reserved():
        raise ValueError("Jalur ini tidak dapat ditampilkan.")
    for component in (*reversed(path.parents), path):
        if component.name.endswith((" ", ".")):
            raise ValueError("Jalur ini tidak dapat ditampilkan.")
        info = component.lstat()
        if info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Jalur ini tidak dapat ditampilkan: {component.name}")
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Hanya file biasa yang dapat ditampilkan.")

    # Verify the open handle before reading in case a directory changed after lstat.
    with path.open("rb") as stream:
        final_path = ctypes.windll.kernel32.GetFinalPathNameByHandleW
        final_path.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
        target = ctypes.create_unicode_buffer(32768)
        length = final_path(msvcrt.get_osfhandle(stream.fileno()), target, len(target), 0)
        if not 0 < length < len(target):
            raise OSError("Tidak dapat memverifikasi jalur file.")
        expected = "\\\\?\\" + str(path)
        if str(path).startswith("\\\\"):
            expected = "\\\\?\\UNC\\" + str(path)[2:]
        if target.value != expected:
            raise ValueError("Jalur file berubah.")
        return stream.read(MAX_BYTES + 1)
