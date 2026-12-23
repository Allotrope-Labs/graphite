"""Package a committed Graphite release without reading local settings or caches."""

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import zipfile


ROOT = Path(__file__).resolve().parent.parent
RUNTIME_FILES = (
    "main.js", "manifest.json", "styles.css", "engine-worker.js", "default_templates.json",
)
NOTICE_FILES = ("docs/THIRD_PARTY_NOTICES.md", "DETEXIFY-ODbL.txt", "FEATHER-LICENSE.txt")
FULL_FEATURES = {
    'nativePenPressure', 'onlineNews', 'fundingInterface', 'remoteFounders', 'networkSettings',
    'breadcrumbsCompatibility', 'developerTools', 'nativeGraph', 'nativeSearch', 'nativeBacklinks',
    'nativeTags', 'interactiveTutorial',
}
INSTALL_FILES = RUNTIME_FILES + NOTICE_FILES + (
    "LICENSE",
    "engine/recognition-subset.json",
    "native/pen-pressure-helper/Program.cs",
    "native/pen-pressure-helper/Lifetime.cs",
    "native/pen-pressure-helper/README.md",
)


def git(*args, input=None):
    return subprocess.check_output(["git", *args], cwd=ROOT, input=input)


def export_objects(commit, objects):
    # Read attributes from the same commit as git archive, even when packaging
    # a tag with a newer working tree. Use NUL separators for arbitrary paths.
    paths = b"".join(name.encode("utf-8") + b"\0" for name in objects)
    fields = git("check-attr", f"--source={commit}", "-z", "--stdin", "export-ignore",
                 input=paths).decode("utf-8").removesuffix("\0").split("\0")
    if len(fields) != 3 * len(objects) or fields[::3] != list(objects):
        raise ValueError("Incomplete export attribute check")
    return {name: objects[name] for name, flag in zip(objects, fields[2::3]) if flag != "set"}


def verify_zip(path, expected):
    with zipfile.ZipFile(path) as archive:
        entries = [entry for entry in archive.infolist() if not entry.is_dir()]
        if len(entries) != len(expected) or {entry.filename for entry in entries} != set(expected):
            raise ValueError(f"Unexpected ZIP entries: {path.name}")
        for name, data in expected.items():
            if archive.read(name) != data:
                raise ValueError(f"ZIP content differs from the commit: {name}")


def verify_profile(bundle, required):
    marker = re.search(rb'^// Graphite profile: ([a-z]+) (\{[^\n]+\})$', bundle, re.MULTILINE)
    if not marker:
        if required:
            raise ValueError('Missing Graphite build profile')
        return  # Tags predating build profiles.
    features = json.loads(marker[2])
    if marker[1] != b'full' or features.keys() != FULL_FEATURES or not all(value is True for value in features.values()):
        raise ValueError('Only a full build can be packaged as the main Graphite release')


def package(ref, output):
    if not output.is_dir() or any(output.iterdir()):
        raise ValueError("Output must be an existing, empty directory")
    if output == ROOT or ROOT in output.parents:
        raise ValueError("Output must be outside the repository")

    commit = git("rev-parse", "--verify", f"{ref}^{{commit}}").decode().strip()
    objects = {}
    for record in git("ls-tree", "-rz", commit).decode("utf-8").split("\0"):
        if not record:
            continue
        metadata, name = record.split("\t", 1)
        mode, kind, oid = metadata.split()
        if kind != "blob" or mode not in {"100644", "100755"}:
            raise ValueError(f"Unsupported tracked entry: {name}")
        objects[name] = oid
    objects = export_objects(commit, objects)
    # Historical tags must still produce their original installation directory.
    manifest = json.loads(git("show", f"{commit}:manifest.json"))
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Invalid release version")
    plugin_id = "graphite-files" if tuple(map(int, version.split('.'))) <= (1, 0, 0) else "graphite"
    if manifest["id"] != plugin_id:
        raise ValueError("Unexpected plugin identity")
    prefix = plugin_id + "/"
    tutorial = prefix + "resources/data/Welcome to Graphite!.graphite"
    # Suppress Windows checkout conversion for this command only; repository and
    # user Git configuration stay untouched. Archives must contain commit bytes.
    backup_bytes = git("-c", "core.autocrlf=false", "archive", "--format=zip", f"--prefix={prefix}", commit)
    with zipfile.ZipFile(io.BytesIO(backup_bytes)) as archive:
        files = {item.filename: archive.read(item) for item in archive.infolist() if not item.is_dir()}
        expected_names = {prefix + name for name in objects}
        if set(files) != expected_names:
            raise ValueError("Git archive differs from the commit's export rules")
        entries = {item.filename: item for item in archive.infolist()}
    object_format = git("rev-parse", "--show-object-format").decode().strip()
    for name, oid in objects.items():
        data = files[prefix + name]
        blob = f"blob {len(data)}\0".encode("ascii") + data
        if hashlib.new(object_format, blob).hexdigest() != oid:
            raise ValueError(f"Archive bytes differ from the committed Git blob: {name}")

    for name in files:
        parts = PurePosixPath(name).parts
        basename = parts[-1]
        if ".." in parts or name.startswith("/") or any(part in {".git", "node_modules", "__pycache__", "graphite-recovery"} for part in parts):
            raise ValueError(f"Unexpected archive path: {name}")
        if (basename.lower() == "data.json" or basename.startswith("personal-")
                or (basename.lower().endswith(".json.gz") and name != prefix + "scripts/recognition-heldout.json.gz")
                or (PurePosixPath(name).suffix.lower() in {".graphite", ".gph", ".bak"} and name != tutorial)):
            raise ValueError(f"Local file in release: {name}")
        if (PurePosixPath(name).suffix.lower() in {".exe", ".dll", ".wasm", ".bin", ".map", ".pyc", ".log"}
                or basename in {"--no-filename", ".{0,100}pressure.{0,140}"}
                or (basename.startswith(".env") and basename != ".env.example")):
            raise ValueError(f"Build intermediate or local-only file in release: {name}")

    def read(name):
        return files[prefix + name]

    verify_profile(read('main.js'), required=prefix + 'src/features.js' in files)

    # Older release tags have neither the drawing nor the bundle banner.
    declaration = b'const GRAPHITE_TUTORIAL_BASE64 = "'
    if tutorial in files or declaration in read("main.js"):
        if tutorial not in files:
            raise ValueError("Source archive is missing the bundled tutorial")
        banner = declaration + base64.b64encode(files[tutorial]) + b'";'
        if banner not in read("main.js"):
            raise ValueError("Tutorial differs from the copy embedded in main.js")

    package_info = json.loads(read("package.json"))
    if package_info["version"] != version or package_info["name"] != plugin_id:
        raise ValueError("Manifest and package identity must match")
    if manifest.get("isDesktopOnly") is not True or not re.fullmatch(r"\d+\.\d+\.\d+", manifest.get('minAppVersion', '')):
        raise ValueError("Unexpected plugin identity or platform declaration")
    for name in NOTICE_FILES:
        notice = read(name).decode("utf-8").replace("\r\n", "\n").replace("\r", "\n").rstrip()
        for bundle in ("main.js", "engine-worker.js"):
            if notice not in read(bundle).decode("utf-8"):
                raise ValueError(f"Missing complete notice {name} in {bundle}")
    for name in ("Program.cs", "Lifetime.cs"):
        source = read(f"native/pen-pressure-helper/{name}").decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
        source = re.sub(r"`|\$\{", lambda match: "${'`'}" if match.group() == "`" else "${'${'}", source)
        # Source validation is also exercised by the three-file installation test.
        if source not in read("main.js").decode("utf-8"):
            raise ValueError(f"Missing readable helper source: {name}")

    plugin = output / f"graphite-{version}-plugin.zip"
    backup = output / f"graphite-{version}-backup.zip"
    install = {prefix + name: read(name) for name in INSTALL_FILES}
    with zipfile.ZipFile(plugin, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in sorted(install):
            info = zipfile.ZipInfo(name, entries[name].date_time)
            info.create_system = 3
            info.external_attr = entries[name].external_attr
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, install[name])
    backup.write_bytes(backup_bytes)
    verify_zip(plugin, install)
    verify_zip(backup, files)
    for name in RUNTIME_FILES:
        (output / name).write_bytes(read(name))

    assets = [output / name for name in RUNTIME_FILES] + [plugin, backup]
    checksums = output / "SHA256SUMS.txt"
    checksums.write_text("".join(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n"
                                 for path in sorted(assets)), encoding="utf-8", newline="\n")
    for line in checksums.read_text(encoding="utf-8").splitlines():
        digest, name = line.split("  ", 1)
        if hashlib.sha256((output / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f"Checksum mismatch: {name}")
    print(f"Packaged Graphite {version} from {commit}")
    print(f"Verified {len(install)} install files, {len(files)} backup files and {len(assets)} SHA-256 checksums")
    for path in sorted([*assets, checksums]):
        print(f"{path.name}: {path.stat().st_size} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD", help="Committed release ref (default: HEAD)")
    parser.add_argument("--output", required=True, type=Path, help="Existing empty output directory outside the repository")
    args = parser.parse_args()
    package(args.ref, args.output.resolve())
