#!/usr/bin/env python3
"""Resumable remotezip subset extractor for OpenSLR SLR80 (my_mm_female.zip)."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import random
import re
import struct
import threading
import time
import zipfile
import zlib
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO, Iterable

if TYPE_CHECKING:
    import requests
    from remotezip import RemoteZip

PRIMARY_URL = "https://openslr.elda.org/resources/80/my_mm_female.zip"
FALLBACK_URL = "https://openslr.trmal.net/resources/80/my_mm_female.zip"
DEFAULT_URLS = (PRIMARY_URL, FALLBACK_URL)
SPEAKER_FILE = re.compile(r"^bur_([^_]+)_[^/]+\.wav$", re.IGNORECASE)
DEFAULT_MAX_PER_SPEAKER = 30
DEFAULT_SEED = 1729
PROGRESS_INTERVAL = 20
SLOW_BYTES_PER_SEC = 15 * 1024  # switch mirror only if persistently slower than 15 KB/s
DEFAULT_WORKERS = 3


def select_subset(
    entries: Iterable[zipfile.ZipInfo | dict],
    max_per_speaker: int = DEFAULT_MAX_PER_SPEAKER,
    seed: int = DEFAULT_SEED,
) -> list[dict]:
    """Select up to `max_per_speaker` WAVs per speaker deterministically."""
    if max_per_speaker <= 0:
        raise ValueError("max_per_speaker must be positive")

    by_speaker: dict[str, list[dict]] = {}
    seen_basenames: set[str] = set()
    for entry in entries:
        if isinstance(entry, dict):
            member = str(entry["archive_member"])
            file_size = int(entry.get("file_size", 0))
            is_dir = bool(entry.get("is_dir", False))
        else:
            member = entry.filename
            file_size = int(entry.file_size)
            is_dir = entry.is_dir()

        if is_dir:
            continue
        name = Path(member).name
        match = SPEAKER_FILE.match(name)
        if match is None:
            continue
        if name in seen_basenames:
            raise ValueError(f"duplicate SLR80 audio basename: {name}")
        seen_basenames.add(name)
        speaker = match.group(1)
        by_speaker.setdefault(speaker, []).append(
            {
                "filename": name,
                "speaker": speaker,
                "archive_member": member,
                "file_size": file_size,
            }
        )

    if not by_speaker:
        raise ValueError("no SLR80 `bur_<speaker>_<hash>.wav` entries found")

    rng = random.Random(seed)
    selected: list[dict] = []
    for speaker in sorted(by_speaker):
        items = sorted(by_speaker[speaker], key=lambda item: item["filename"])
        rng.shuffle(items)
        take = items[:max_per_speaker] if len(items) > max_per_speaker else items
        selected.extend(sorted(take, key=lambda item: item["filename"]))

    selected.sort(key=lambda item: (item["speaker"], item["filename"]))
    return selected


def _is_already_extracted(dest: Path, expected_size: int) -> bool:
    if not dest.is_file():
        return False
    actual = dest.stat().st_size
    if expected_size > 0:
        return actual == expected_size
    return actual > 0


def _read_from_partial_zip(stream: BinaryIO, part_size: int, info: zipfile.ZipInfo) -> bytes | None:
    """Extract and CRC-verify one ZipInfo entry from a truncated .zip.part file if complete."""
    if info.header_offset + 30 > part_size:
        return None
    stream.seek(info.header_offset)
    header = stream.read(30)
    if len(header) < 30:
        return None
    sig, _ver, _flag, method, _mtime, _mdate, _crc, _comp, _uncomp, fname_len, extra_len = (
        struct.unpack("<IHHHHHIIIHH", header)
    )
    if sig != 0x04034B50:
        return None
    data_offset = info.header_offset + 30 + fname_len + extra_len
    if data_offset + info.compress_size > part_size:
        return None
    stream.seek(data_offset)
    payload = stream.read(info.compress_size)
    if len(payload) != info.compress_size:
        return None
    if info.compress_type == zipfile.ZIP_STORED:
        data = payload
    elif info.compress_type == zipfile.ZIP_DEFLATED:
        data = zlib.decompress(payload, -zlib.MAX_WBITS)
    else:
        return None
    if len(data) != info.file_size:
        return None
    if (zlib.crc32(data) & 0xFFFFFFFF) != info.CRC:
        return None
    return data


def _open_remote_zip(
    url: str, timeout: float, session: "requests.Session | None" = None
) -> "RemoteZip":
    from remotezip import RemoteZip

    if session is None:
        return RemoteZip(url, timeout=timeout)
    return RemoteZip(url, session=session, timeout=timeout)


def _list_from_mirrors(
    urls: tuple[str, ...], timeout: float
) -> tuple[str, list[zipfile.ZipInfo]]:
    last_error: Exception | None = None
    for url in urls:
        try:
            print(f"Listing archive via remotezip: {url}", flush=True)
            t0 = time.perf_counter()
            with _open_remote_zip(url, timeout=timeout) as rz:
                infos = rz.infolist()
            elapsed = time.perf_counter() - t0
            print(f"Listed {len(infos)} entries from {url} in {elapsed:.2f}s", flush=True)
            return url, infos
        except Exception as exc:
            last_error = exc
            print(f"Mirror listing failed ({url}): {exc}", flush=True)
    raise RuntimeError(f"failed to list SLR80 archive from all mirrors: {last_error}")


def fetch_subset(
    audio_dir: Path,
    manifest_path: Path,
    urls: tuple[str, ...] = DEFAULT_URLS,
    max_per_speaker: int = DEFAULT_MAX_PER_SPEAKER,
    seed: int = DEFAULT_SEED,
    retries: int = 4,
    timeout: float = 30.0,
    workers: int = DEFAULT_WORKERS,
    partial_zip: Path | None = None,
) -> dict:
    audio_dir.mkdir(parents=True, exist_ok=True)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)

    for stale_part in audio_dir.glob("*.part"):
        stale_part.unlink(missing_ok=True)

    active_url, infos = _list_from_mirrors(urls, timeout=timeout)
    info_by_member = {info.filename: info for info in infos}
    selected = select_subset(infos, max_per_speaker=max_per_speaker, seed=seed)

    speaker_counts: dict[str, int] = {}
    for item in selected:
        speaker_counts[item["speaker"]] = speaker_counts.get(item["speaker"], 0) + 1

    total = len(selected)
    extracted = 0
    skipped = 0
    failed: list[dict] = []

    pending: list[dict] = []
    part_stream: BinaryIO | None = None
    part_size = 0
    if partial_zip is not None and partial_zip.is_file():
        part_size = partial_zip.stat().st_size
        part_stream = partial_zip.open("rb")

    try:
        for index, item in enumerate(selected, start=1):
            dest = audio_dir / item["filename"]
            if _is_already_extracted(dest, item["file_size"]):
                skipped += 1
                if index % PROGRESS_INTERVAL == 0 or index == total:
                    print(
                        f"[progress {index}/{total}] extracted={extracted} skipped={skipped} (cached)",
                        flush=True,
                    )
                continue

            if part_stream is not None:
                info = info_by_member.get(item["archive_member"])
                if info is not None:
                    try:
                        local_data = _read_from_partial_zip(part_stream, part_size, info)
                    except Exception:
                        local_data = None
                    if local_data is not None:
                        tmp_dest = dest.with_suffix(".wav.part")
                        tmp_dest.write_bytes(local_data)
                        tmp_dest.replace(dest)
                        extracted += 1
                        if index % PROGRESS_INTERVAL == 0 or index == total:
                            print(
                                f"[progress {index}/{total}] extracted={extracted} "
                                f"skipped={skipped} (local partial zip)",
                                flush=True,
                            )
                        continue

            pending.append(item)
    finally:
        if part_stream is not None:
            part_stream.close()

    if pending:
        import requests

        start_mirror_index = urls.index(active_url) if active_url in urls else 0
        lock = threading.Lock()
        thread_local = threading.local()
        open_handles: list[RemoteZip] = []
        open_sessions: list[requests.Session] = []
        worker_counter = 0

        def get_thread_state():
            nonlocal worker_counter
            if not hasattr(thread_local, "rz"):
                with lock:
                    idx = worker_counter
                    worker_counter += 1
                session = requests.Session()
                with lock:
                    open_sessions.append(session)
                thread_local.session = session
                thread_local.rz = None
                thread_local.mirror_index = start_mirror_index
                thread_local.slow_streak = 0
            return thread_local

        def download_one(item: dict) -> tuple[bool, dict | None]:
            state = get_thread_state()
            dest = audio_dir / item["filename"]
            tmp_dest = dest.with_suffix(".wav.part")
            last_err: Exception | None = None

            for attempt in range(1, retries + 1):
                try:
                    if state.rz is None:
                        state.rz = _open_remote_zip(
                            urls[state.mirror_index],
                            timeout=timeout,
                            session=state.session,
                        )
                        with lock:
                            open_handles.append(state.rz)
                    t0 = time.perf_counter()
                    data = state.rz.read(item["archive_member"])
                    elapsed = max(time.perf_counter() - t0, 1e-4)
                    if item["file_size"] > 0 and len(data) != item["file_size"]:
                        raise IOError(
                            f"size mismatch for {item['filename']}: "
                            f"got {len(data)}, expected {item['file_size']}"
                        )
                    tmp_dest.write_bytes(data)
                    tmp_dest.replace(dest)

                    speed = len(data) / elapsed
                    if speed < SLOW_BYTES_PER_SEC:
                        state.slow_streak += 1
                    else:
                        state.slow_streak = 0
                    if state.slow_streak >= 8 and len(urls) > 1:
                        next_index = (state.mirror_index + 1) % len(urls)
                        with lock:
                            print(
                                f"Mirror {urls[state.mirror_index]} slow ({speed / 1024:.1f} KB/s); "
                                f"switching to {urls[next_index]}",
                                flush=True,
                            )
                        try:
                            state.rz.close()
                        except Exception:
                            pass
                        state.rz = None
                        state.mirror_index = next_index
                        state.slow_streak = 0
                    return True, None
                except Exception as exc:
                    last_err = exc
                    if tmp_dest.exists():
                        tmp_dest.unlink(missing_ok=True)
                    if state.rz is not None:
                        try:
                            state.rz.close()
                        except Exception:
                            pass
                        state.rz = None
                    if len(urls) > 1:
                        state.mirror_index = (state.mirror_index + 1) % len(urls)
                    wait_s = min(8.0, 0.75 * (2 ** (attempt - 1)))
                    if "503" in str(exc) and len(urls) > 1:
                        # Prefer primary mirror after transient 503 from secondary
                        state.mirror_index = 0
                    with lock:
                        print(
                            f"Retry {attempt}/{retries} for {item['filename']} "
                            f"(next mirror: {urls[state.mirror_index]}): {exc}",
                            flush=True,
                        )
                    time.sleep(wait_s)

            return False, {"filename": item["filename"], "error": str(last_err)}

        try:
            worker_count = max(1, min(workers, len(pending)))
            with ThreadPoolExecutor(max_workers=worker_count) as pool:
                futures = [pool.submit(download_one, item) for item in pending]
                done_offset = 0
                for future in as_completed(futures):
                    ok, err_item = future.result()
                    done_offset += 1
                    if ok:
                        extracted += 1
                    elif err_item is not None:
                        failed.append(err_item)
                    done_count = skipped + done_offset
                    if done_count % PROGRESS_INTERVAL == 0 or done_count == total:
                        print(
                            f"[progress {done_count}/{total}] extracted={extracted} "
                            f"skipped={skipped} failed={len(failed)}",
                            flush=True,
                        )
        finally:
            for handle in open_handles:
                try:
                    handle.close()
                except Exception:
                    pass
            for session in open_sessions:
                try:
                    session.close()
                except Exception:
                    pass

    manifest = {
        "dataset": "OpenSLR SLR80 my_mm_female",
        "primary_url": urls[0],
        "fallback_url": urls[1] if len(urls) > 1 else None,
        "rule": {
            "max_wavs_per_speaker": max_per_speaker,
            "if_fewer_take_all": True,
            "speaker_id_source": "filename regex ^bur_([^_]+)_[^/]+\\.wav$",
            "seed": seed,
        },
        "total_selected": total,
        "extracted_this_run": extracted,
        "skipped_existing": skipped,
        "failed_count": len(failed),
        "failed": failed,
        "speaker_count": len(speaker_counts),
        "speaker_counts": speaker_counts,
        "files": selected,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    if failed:
        raise RuntimeError(f"failed to extract {len(failed)} file(s); rerun to resume")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Download a deterministic 30-WAV-per-speaker subset of SLR80 via remotezip."
    )
    parser.add_argument(
        "--data-dir", type=Path, default=Path(__file__).with_name("data")
    )
    parser.add_argument("--audio-dir", type=Path)
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--max-per-speaker", type=int, default=DEFAULT_MAX_PER_SPEAKER)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--retries", type=int, default=4)
    parser.add_argument("--timeout", type=float, default=30.0)
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    args = parser.parse_args()

    data_dir = args.data_dir.resolve()
    audio_dir = (args.audio_dir or data_dir / "audio").resolve()
    manifest_path = (args.manifest or data_dir / "slr80_subset_manifest.json").resolve()
    partial_zip = data_dir / "my_mm_female.zip.part"
    manifest = fetch_subset(
        audio_dir=audio_dir,
        manifest_path=manifest_path,
        max_per_speaker=args.max_per_speaker,
        seed=args.seed,
        retries=args.retries,
        timeout=args.timeout,
        workers=args.workers,
        partial_zip=partial_zip if partial_zip.is_file() else None,
    )
    print(
        f"Subset ready: {manifest['total_selected']} files across "
        f"{manifest['speaker_count']} speakers (manifest: {manifest_path})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
