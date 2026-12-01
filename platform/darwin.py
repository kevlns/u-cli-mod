# Copyright © 2026 Vant <sl_kevln@163.com>
"""Read the kernel's argv boundaries for same-user Unity processes on Darwin."""
import ctypes
import errno
import fcntl
import json
import os
import struct
import subprocess
import sys


def args_for(pid):
    libc = ctypes.CDLL(None, use_errno=True)
    mib = (ctypes.c_int * 3)(1, 49, pid)  # CTL_KERN, KERN_PROCARGS2
    buf = ctypes.create_string_buffer(os.sysconf("SC_ARG_MAX"))
    length = ctypes.c_size_t(len(buf))
    if libc.sysctl(mib, 3, buf, ctypes.byref(length), None, 0) != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))
    raw = buf.raw[:length.value]
    argc, = struct.unpack_from("=i", raw)
    if argc < 1:
        raise ValueError("Empty process arguments")
    end = raw.index(b"\0", 4)
    start = end
    while start < len(raw) and raw[start] == 0:
        start += 1
    args = raw[start:].split(b"\0", argc)[:argc]
    if len(args) != argc:
        raise ValueError("Incomplete process arguments")
    return [os.fsdecode(arg) for arg in args]


def identity(pid):
    # Apple's proc_bsdinfo includes PID, owner and a microsecond creation stamp.
    layout = struct.Struct("=12I16s32s6I2Q")
    buf = ctypes.create_string_buffer(layout.size)
    lib = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
    if lib.proc_pidinfo(pid, 3, 0, buf, layout.size) != layout.size:
        code = ctypes.get_errno() or errno.ESRCH
        raise OSError(code, os.strerror(code))
    fields = layout.unpack(buf.raw)
    path = ctypes.create_string_buffer(4096)
    if not lib.proc_pidpath(pid, path, len(path)):
        code = ctypes.get_errno() or errno.ESRCH
        raise OSError(code, os.strerror(code))
    return fields[3], fields[5], str(fields[-2] * 1000000 + fields[-1]), os.fsdecode(path.value)


def editors():
    listing = subprocess.check_output(
        ["/bin/ps", "-axww", "-o", "uid=,pid=,ucomm="],
        env=dict(os.environ, LC_ALL="C"), text=True)
    result = []
    for line in listing.splitlines():
        fields = line.split(None, 2)
        if len(fields) != 3 or fields[2] != "Unity" or int(fields[0]) != os.getuid():
            continue
        pid = int(fields[1])
        try:
            first = identity(pid)
            if first[0] != pid or first[1] != os.getuid() or not first[3].endswith("/Contents/MacOS/Unity"):
                continue
            args = args_for(pid)
            if identity(pid) != first:
                continue
        except OSError as error:
            if error.errno in (errno.ENOENT, errno.ESRCH):
                continue
            raise
        if "-adb2" in args or any(arg.startswith("AssetImportWorker") and arg[len("AssetImportWorker"):].isdigit() for arg in args):
            continue
        # A missing -projectPath can be an unbound editor; the lock owner is
        # checked independently when replacing or opening a project.
        pos = next((i for i, arg in enumerate(args) if arg.lower() == "-projectpath"), -1)
        project = os.path.realpath(args[pos+1]) if 0 <= pos < len(args)-1 else None
        result.append(dict(ProcessId=pid, Started=first[2],
                           ExecutablePath=os.path.realpath(first[3]), Project=project,
                           Lease=next((a[11:] for a in args if a.startswith("-vantLease=")), None)))
    return result


if __name__ == "__main__":
    if sys.argv[1] == "lock":
        fd = os.open(sys.argv[2], os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit(75)
        print("locked", flush=True)
        sys.stdin.buffer.read()
    else:
        print(json.dumps(editors()))
